// lib/notify.js
// v2.0 - Delivery + admin notifications for MIDAS MARKET.
// Channels:
//   - Email (Nodemailer)         -> SMTP_* from env OR admin-set settings (admin takes precedence)
//   - Telegram bot (HTTP API)    -> TELEGRAM_BOT_TOKEN from env OR admin-set settings
//   - Always logs to console as fallback
//
// v2.0 change: notify module now accepts a `store` reference so it can read admin-set
// SMTP/Telegram config from in-memory settings. The env vars remain as a fallback.
//
// Used by:
//   - lib/payments.js when an order is auto-verified (paid) or auto-fulfilled
//   - server.js when a new order is created (admin alert)

let nodemailer = null;
let transporter = null;
let transporterKey = '';     // signature of current transporter config so we recreate on admin change
let lastInitError = null;

// The store reference is set via notify.bindStore(store) at boot.
let boundStore = null;
function bindStore(s) { boundStore = s; }

// Read effective SMTP config: admin-set settings take precedence over env
function getSmtpConfig() {
  // env defaults
  let cfg = {
    host: process.env.SMTP_HOST || '',
    port: Number(process.env.SMTP_PORT) || 587,
    secure: process.env.SMTP_SECURE === 'true',
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASSWORD || '',
    from: process.env.SMTP_FROM || ''
  };
  // admin-set overrides
  if (boundStore) {
    const s = boundStore.getSettings();
    if (s.smtpHost) cfg.host = s.smtpHost;
    if (s.smtpPort) cfg.port = Number(s.smtpPort) || 587;
    if (s.smtpSecure !== undefined) cfg.secure = !!s.smtpSecure;
    if (s.smtpUser) cfg.user = s.smtpUser;
    if (s.smtpPassword) cfg.pass = s.smtpPassword;
    if (s.smtpFrom) cfg.from = s.smtpFrom;
  }
  return cfg;
}

function getTelegramToken() {
  if (boundStore) {
    const s = boundStore.getSettings();
    if (s.telegramBotToken) return s.telegramBotToken;
  }
  return process.env.TELEGRAM_BOT_TOKEN || '';
}

function tryInitNodemailer() {
  const cfg = getSmtpConfig();
  if (!cfg.host) {
    lastInitError = 'SMTP_HOST not set (configure in .env or admin Notifications tab)';
    return false;
  }
  // Recreate transporter if config changed (admin updated credentials)
  const sig = cfg.host + ':' + cfg.port + ':' + cfg.user + ':' + (cfg.pass ? 'set' : 'empty');
  if (transporter && transporterKey === sig) return true;
  try {
    nodemailer = require('nodemailer');
    transporter = nodemailer.createTransport({
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      auth: cfg.user ? { user: cfg.user, pass: cfg.pass } : undefined
    });
    transporterKey = sig;
    lastInitError = null;
    console.log('[notify] Nodemailer configured for', cfg.host);
    return true;
  } catch (e) {
    lastInitError = String(e);
    console.warn('[notify] Nodemailer not available:', lastInitError);
    return false;
  }
}

// ---------- Telegram bot send ----------
async function sendTelegram(chatId, text) {
  const token = getTelegramToken();
  if (!token || !chatId) return { ok: false, reason: 'no bot token or chatId' };
  // chatId for a buyer must be their numeric Telegram user ID (which the bot must have
  // received via /start from the buyer). For admin alerts, set TELEGRAM_ADMIN_CHAT_ID.
  try {
    const res = await fetch(
      `https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: text,
          parse_mode: 'HTML',
          disable_web_page_preview: true
        })
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!data.ok) return { ok: false, reason: data.description || ('HTTP ' + res.status) };
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: String(e) };
  }
}

const fetch2 = (...args) => import('node-fetch').then(({ default: f }) => f(...args));
async function fetch(...args) { return fetch2(...args); }

// Resolve a buyer's contact into a Telegram chat_id we can DM.
// In v1.2 this is a stub: the buyer must have started a conversation with the bot
// and we'd need a webhook to capture their chat_id. For now, if the buyer's
// telegram field is a numeric ID we use it directly; otherwise we skip Telegram
// and rely on email.
function resolveTelegramChatId(contact) {
  if (!contact) return null;
  if (contact.telegram && /^\d+$/.test(contact.telegram.trim())) {
    return contact.telegram.trim();
  }
  return null;
}

// ---------- email send ----------
async function sendEmail(to, subject, html) {
  if (!tryInitNodemailer()) {
    return { ok: false, reason: lastInitError || 'mail not configured' };
  }
  const cfg = getSmtpConfig();
  const from = cfg.from || 'MIDAS MARKET <noreply@localhost>';
  try {
    const info = await transporter.sendMail({ from, to, subject, html });
    console.log('[notify] Email sent to', to, ' messageId=', info.messageId);
    return { ok: true, messageId: info.messageId };
  } catch (e) {
    console.warn('[notify] Email send failed:', String(e));
    return { ok: false, reason: String(e) };
  }
}

// ---------- public API ----------

// Called when a new order is created (admin alert + buyer confirmation)
function onNewOrder(order, product) {
  // v2.0: read admin contact from settings (admin-set) with env fallback
  let adminTg = process.env.ADMIN_TELEGRAM || '';
  let adminEmail = process.env.ADMIN_EMAIL || '';
  if (boundStore) {
    const s = boundStore.getSettings();
    if (s.adminTelegram) adminTg = s.adminTelegram;
    if (s.adminEmail) adminEmail = s.adminEmail;
  }
  const adminChatId = process.env.TELEGRAM_ADMIN_CHAT_ID;
  const lines = [
    '🛒 <b>New order</b>',
    'Product: ' + (order.productName || '-'),
    'Qty: ' + (order.quantity || 1),
    'Total: ' + order.total + ' ' + (order.currency || 'USDC'),
    'Method: ' + (order.paymentMethod || '-'),
    'Contact: ' + contactStr(order.contact),
    'Order ID: <code>' + order.id + '</code>'
  ];
  const html = lines.join('\n');

  if (adminChatId) {
    sendTelegram(adminChatId, html);
  } else if (adminTg) {
    // No bot chat_id captured yet - just log. Admin should check the dashboard.
    console.log('[notify] New order', order.id, '- admin telegram:', adminTg, '(bot delivery requires TELEGRAM_ADMIN_CHAT_ID)');
  } else {
    console.log('[notify] New order', order.id);
  }
  if (adminEmail) {
    sendEmail(adminEmail, 'New MIDAS MARKET order ' + order.id.slice(0, 10),
      '<h2>New order</h2><pre>' + lines.map(l => l.replace(/<[^>]+>/g, '')).join('\n') + '</pre>');
  }
}

// Called when auto-verify confirms a payment (paid, but not auto-delivered)
function onOrderPaid(order, product) {
  console.log('[notify] Order', order.id, 'auto-verified as paid');
  const buyerEmail = order.contact && order.contact.email;
  const buyerTg = resolveTelegramChatId(order.contact);
  const buyerMsg = '✅ Payment confirmed for your MIDAS MARKET order ' + order.id.slice(0, 10) +
    '. We are preparing your delivery. Total: ' + order.total + ' ' + order.currency + '.';
  if (buyerEmail) {
    sendEmail(buyerEmail, 'Payment confirmed - MIDAS MARKET order ' + order.id.slice(0, 10),
      '<p>' + buyerMsg + '</p>');
  }
  if (buyerTg) {
    sendTelegram(buyerTg, buyerMsg);
  }
}

// Called when an order is auto-fulfilled (autoDeliver product)
function onOrderFulfilled(order, product) {
  console.log('[notify] Order', order.id, 'auto-fulfilled');
  const buyerEmail = order.contact && order.contact.email;
  const buyerTg = resolveTelegramChatId(order.contact);
  const deliveryMsg =
    '🎉 Your MIDAS MARKET order is fulfilled!\n\n' +
    'Product: ' + (order.productName || '-') + '\n' +
    'Total: ' + order.total + ' ' + order.currency + '\n\n' +
    'Delivery details:\n' + (product && product.description || 'See the product page or contact us if you need help.') + '\n\n' +
    'Thank you for shopping with MIDAS MARKET!';
  if (buyerEmail) {
    sendEmail(buyerEmail, 'Your MIDAS MARKET order is delivered',
      '<p>' + deliveryMsg.replace(/\n/g, '<br>') + '</p>');
  }
  if (buyerTg) {
    sendTelegram(buyerTg, deliveryMsg);
  }
}

// Called by admin via /api/admin/notify-test to verify email/telegram config
async function sendTest(toEmail, toChatId) {
  const results = {};
  if (toEmail) {
    results.email = await sendEmail(toEmail, 'MIDAS MARKET test notification',
      '<p>This is a test notification from MIDAS MARKET. If you received this, your SMTP config is working.</p>');
  }
  if (toChatId) {
    results.telegram = await sendTelegram(toChatId, '🔔 Test notification from MIDAS MARKET v1.2');
  }
  return results;
}

function contactStr(c) {
  if (!c) return '-';
  const parts = [];
  if (c.telegram) parts.push('TG:' + c.telegram);
  if (c.whatsapp) parts.push('WA:' + c.whatsapp);
  if (c.email) parts.push(c.email);
  return parts.length ? parts.join(' · ') : '-';
}

function isConfigured() {
  // Check both env vars AND admin-set settings
  const cfg = getSmtpConfig();
  return {
    email: !!cfg.host,
    telegram: !!getTelegramToken(),
    emailSource: boundStore && boundStore.getSettings().smtpHost ? 'admin' : (process.env.SMTP_HOST ? 'env' : 'none'),
    telegramSource: boundStore && boundStore.getSettings().telegramBotToken ? 'admin' : (process.env.TELEGRAM_BOT_TOKEN ? 'env' : 'none')
  };
}

module.exports = {
  bindStore,
  onNewOrder,
  onOrderPaid,
  onOrderFulfilled,
  sendTest,
  sendEmail,
  sendTelegram,
  isConfigured,
  contactStr
};
