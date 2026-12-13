// lib/store.js
// In-memory data store for MIDAS MARKET v2.1.
// Acts as a write-through cache in front of the Google Apps Script backend.
// All mutations are pushed to Google Sheets (if configured) AND mirrored locally
// so the 5-second sync endpoint stays fast and doesn't hammer the Apps Script URL.

const crypto = require('crypto');

const APP_VERSION = process.env.APP_VERSION || '2.2.1';

// ---------- in-memory state ----------
let products = [];
let orders = [];
let tickets = [];
let categories = ['eBook', 'Software', 'Course', 'Gift Card', 'Subscription', 'General'];
let settings = {
  // Version (auto-displayed in UI)
  appVersion: APP_VERSION,
  // v2.1: Master payment toggle - when false, checkout is disabled storefront-wide
  paymentsEnabled: true,
  // v2.2.1: Per-payment-method toggles (independent of master toggle)
  usdcEnabled: true,
  ltcEnabled: true,
  usdtEnabled: true,
  // v2.2.1: Admin password (can be reset from Google Sheet Settings tab)
  // Empty = use env var ADMIN_PASSWORD; non-empty = use this value
  adminPassword: '',
  // Google Sheet
  googleSheetUrl: process.env.GOOGLE_SHEET_URL || '',
  // Crypto wallets - each one is shown in the checkout modal only if non-empty
  merchantUsdcAddress: process.env.MERCHANT_USDC_ADDRESS || '0xMIDAS_MERCHANT_WALLET_REPLACE_ME',
  merchantUsdcNetwork: process.env.MERCHANT_USDC_NETWORK || 'Polygon',
  merchantUsdcToken: process.env.MERCHANT_USDC_TOKEN || 'USDC',
  merchantLtcAddress: process.env.MERCHANT_LTC_ADDRESS || '',
  merchantLtcNetwork: 'Litecoin',
  merchantLtcToken: 'LTC',
  merchantUsdtBep20Address: process.env.MERCHANT_USDT_BEP20_ADDRESS || '',
  merchantUsdtBep20Network: 'BEP20 (BSC)',
  merchantUsdtBep20Token: 'USDT',
  // Store branding (v1.2)
  storeName: 'MIDAS MARKET',
  storeTagline: 'Digital goods, instant delivery, paid in crypto',
  storeLogo: 'icon.svg',
  heroImage: '',
  heroTitle: 'Digital goods, instant delivery, paid in crypto',
  heroBody: 'Browse, click any product for full details, then checkout with crypto. Telegram, WhatsApp, or email required so we can deliver.',
  // Admin contact (v1.2)
  adminTelegram: process.env.ADMIN_TELEGRAM || '',
  adminWhatsapp: process.env.ADMIN_WHATSAPP || '',
  adminEmail: process.env.ADMIN_EMAIL || '',
  // Marquee + footer (v1.2)
  marqueeText: '⚠️ NO REFUND POLICY — Please read each product description carefully before checkout. All sales are final. Digital goods are delivered only after payment confirms.',
  footerNoRefundText: 'No Refund Policy — All sales are final. Read product descriptions carefully before paying. Digital goods are non-refundable once delivered.',
  // Auto payment verification (v1.2)
  autoFulfillOnVerify: process.env.AUTO_FULFILL_ON_VERIFY !== 'false',
  polygonscanApiKey: process.env.POLYGONSCAN_API_KEY || '',
  bscscanApiKey: process.env.BSCSCAN_API_KEY || '',
  // v2.0: SMTP + Telegram (admin-settable)
  smtpHost: process.env.SMTP_HOST || '',
  smtpPort: process.env.SMTP_PORT || '587',
  smtpSecure: process.env.SMTP_SECURE === 'true',
  smtpUser: process.env.SMTP_USER || '',
  smtpPassword: process.env.SMTP_PASSWORD || '',
  smtpFrom: process.env.SMTP_FROM || '',
  telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || '',
  // Future payment methods (displayed in footer)
  futurePaymentMethods: [
    'Paystack', 'Flutterwave', 'Moniepoint', 'Opay', 'PalmPay',
    'Stripe', 'Alipay', 'Square', 'SWIFT / Wire'
  ]
};

// Track which orders we've already notified the admin about (so we only ping on NEW ones)
let notifiedOrderIds = new Set();

// "lastUpdated" counters - bump on every mutation.
// The 5-second sync endpoint compares these with what the client last saw
// so the browser only re-renders blocks that actually changed.
let stateVersion = 1;
let lastSyncTimestamp = Date.now();

// ---------- seed data (digital goods) ----------
function seed() {
  if (products.length > 0) return;
  const now = Date.now();
  products = [
    {
      id: 'p_' + crypto.randomBytes(6).toString('hex'),
      name: 'Crypto Trading Beginners eBook (PDF)',
      price: 15,
      currency: 'USDC',
      category: 'eBook',
      image: 'assets/product-ebook-trading.svg',
      description: 'A 120-page beginner-friendly guide to spot trading, risk management and wallet security. Updated for 2026. Instant download link delivered to your contact after payment confirmation.',
      stock: 999,
      createdAt: now - 86400000 * 7,
      updatedAt: now - 86400000 * 7,
      active: true
    },
    {
      id: 'p_' + crypto.randomBytes(6).toString('hex'),
      name: '1-Year VPN Subscription License',
      price: 24,
      currency: 'USDC',
      category: 'Software',
      image: 'assets/product-vpn.svg',
      description: 'Premium no-logs VPN, 60+ locations, up to 5 devices, 1 year. Activation code emailed/DMed within 10 minutes of confirmed payment.',
      stock: 200,
      createdAt: now - 86400000 * 5,
      updatedAt: now - 86400000 * 2,
      active: true
    },
    {
      id: 'p_' + crypto.randomBytes(6).toString('hex'),
      name: 'Adobe Photoshop 2026 Course Access',
      price: 35,
      currency: 'USDC',
      category: 'Course',
      image: 'assets/product-course-ps.svg',
      description: '8 hours of project-based lessons, raw files included, lifetime access. Enrollment credentials sent to your Telegram/WhatsApp/email after checkout.',
      stock: 50,
      createdAt: now - 86400000 * 3,
      updatedAt: now - 86400000 * 1,
      active: true
    },
    {
      id: 'p_' + crypto.randomBytes(6).toString('hex'),
      name: '$25 Amazon Gift Card (US)',
      price: 24.5,
      currency: 'USDC',
      category: 'Gift Card',
      image: 'assets/product-giftcard.svg',
      description: 'Digital Amazon.com gift card code, redeemable on US accounts. Slight discount vs face value. Code delivered instantly after payment clears.',
      stock: 80,
      createdAt: now - 86400000 * 2,
      updatedAt: now - 86400000 * 2,
      active: true
    },
    {
      id: 'p_' + crypto.randomBytes(6).toString('hex'),
      name: 'ChatGPT Plus 1-Month Shared Slot',
      price: 9,
      currency: 'USDC',
      category: 'Subscription',
      image: 'assets/product-chatgpt.svg',
      description: 'Shared ChatGPT Plus slot, 1 month, 30 messages/day fair-use. Login sent within 15 minutes of payment confirmation.',
      stock: 30,
      createdAt: now - 86400000,
      updatedAt: now - 3600000 * 6,
      active: true
    },
    {
      id: 'p_' + crypto.randomBytes(6).toString('hex'),
      name: 'Canva Pro 1-Year Invite',
      price: 12,
      currency: 'USDC',
      category: 'Subscription',
      image: 'assets/product-canva.svg',
      description: 'Canva Pro team invite, valid 1 year. Send your Canva-registered email after checkout and we will invite you within 30 minutes.',
      stock: 100,
      createdAt: now - 3600000 * 12,
      updatedAt: now - 3600000 * 2,
      active: true
    }
  ];
  bump();
}

// ---------- versioning ----------
function bump() {
  stateVersion++;
  lastSyncTimestamp = Date.now();
}

// ---------- accessors ----------
function getProducts() { return products; }
function getOrders() { return orders; }
function getTickets() { return tickets; }
function getSettings() { return settings; }
function getCategories() { return categories; }
function getVersion() { return stateVersion; }
function getLastSync() { return lastSyncTimestamp; }
function getAppVersion() { return APP_VERSION; }

function findProduct(id) {
  return products.find(p => p.id === id);
}

function findOrder(id) {
  return orders.find(o => o.id === id);
}

function findTicket(id) {
  return tickets.find(t => t.id === id);
}

// v2.1: Find tickets by contact info (for customer ticket tracking)
// Returns tickets where any contact field matches the query (partial, case-insensitive)
function findTicketsByContact(contactQuery) {
  const q = (contactQuery || '').trim().toLowerCase();
  if (!q) return [];
  return tickets.filter(t => {
    const c = t.contact || {};
    return [c.telegram, c.whatsapp, c.email].some(v =>
      v && v.toLowerCase().includes(q)
    );
  }).map(t => ({
    id: t.id,
    subject: t.subject,
    message: t.message,
    status: t.status,
    reply: t.reply,
    orderId: t.orderId,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
    contactMasked: {
      telegram: maskContact(t.contact && t.contact.telegram),
      whatsapp: maskContact(t.contact && t.contact.whatsapp),
      email: maskContact(t.contact && t.contact.email)
    }
  }));
}

// v2.1: mask helper for public ticket tracking responses
function maskContact(v) {
  if (!v) return '';
  if (v.length <= 4) return v[0] + '***';
  if (v.includes('@') && v.indexOf('@') > 2) return v.slice(0, 2) + '***' + v.slice(v.indexOf('@'));
  if (v.startsWith('@')) return v.slice(0, 4) + '***' + v.slice(-3);
  return v.slice(0, 3) + '****' + v.slice(-3);
}

// ---------- mutations ----------
function addProduct(data) {
  const p = {
    id: 'p_' + crypto.randomBytes(6).toString('hex'),
    name: (data.name || '').toString().slice(0, 200),
    price: Number(data.price) || 0,
    currency: (data.currency || 'USDC').toString(),
    category: (data.category || 'General').toString().slice(0, 60),
    image: (data.image || 'assets/product-placeholder.svg').toString(),
    description: (data.description || '').toString().slice(0, 4000),
    stock: Number(data.stock) || 0,
    autoDeliver: data.autoDeliver === true, // v1.2: auto-fulfill when payment verifies
    createdAt: Date.now(),
    updatedAt: Date.now(),
    active: data.active !== false
  };
  products.unshift(p);
  bump();
  return p;
}

// v1.2: duplicate a product - copy all fields except id, reset createdAt/updatedAt,
// append "(copy)" to name, set stock to 0 so admin can fix it before going live.
function duplicateProduct(id) {
  const orig = findProduct(id);
  if (!orig) return null;
  const copy = {
    ...orig,
    id: 'p_' + crypto.randomBytes(6).toString('hex'),
    name: (orig.name + ' (copy)').slice(0, 200),
    stock: 0,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    active: false // start hidden until admin is ready
  };
  products.unshift(copy);
  bump();
  return copy;
}

// v1.2: category CRUD
function addCategory(name) {
  const n = (name || '').toString().trim().slice(0, 60);
  if (!n) return null;
  if (categories.includes(n)) return null;
  categories.push(n);
  bump();
  return n;
}
function deleteCategory(name) {
  const i = categories.indexOf(name);
  if (i < 0) return false;
  categories.splice(i, 1);
  bump();
  return true;
}
function renameCategory(oldName, newName) {
  const n = (newName || '').toString().trim().slice(0, 60);
  if (!n || !categories.includes(oldName)) return false;
  const i = categories.indexOf(oldName);
  categories[i] = n;
  // Also rename on every product that uses the old category
  products.forEach(p => { if (p.category === oldName) p.category = n; });
  bump();
  return true;
}

function updateProduct(id, patch) {
  const p = findProduct(id);
  if (!p) return null;
  if (patch.name !== undefined) p.name = patch.name.slice(0, 200);
  if (patch.price !== undefined) p.price = Number(patch.price) || 0;
  if (patch.currency !== undefined) p.currency = patch.currency;
  if (patch.category !== undefined) p.category = patch.category.slice(0, 60);
  if (patch.image !== undefined) p.image = patch.image;
  if (patch.description !== undefined) p.description = patch.description.slice(0, 4000);
  if (patch.stock !== undefined) p.stock = Number(patch.stock) || 0;
  if (patch.active !== undefined) p.active = !!patch.active;
  if (patch.autoDeliver !== undefined) p.autoDeliver = !!patch.autoDeliver;
  p.updatedAt = Date.now();
  bump();
  return p;
}

function deleteProduct(id) {
  const i = products.findIndex(p => p.id === id);
  if (i < 0) return false;
  products.splice(i, 1);
  bump();
  return true;
}

function createOrder(data) {
  const product = findProduct(data.productId);
  if (!product) return null;
  const qty = Math.max(1, Number(data.quantity) || 1);

  // Resolve the chosen payment method + address from settings.
  // Falls back to USDC Polygon if the buyer didn't pick one or the chosen one is not configured.
  const method = (data.paymentMethod || 'USDC-Polygon').toString();
  let paymentAddress = settings.merchantUsdcAddress;
  let paymentNetwork = settings.merchantUsdcNetwork;
  let paymentToken = settings.merchantUsdcToken;
  if (method === 'LTC' && settings.merchantLtcAddress) {
    paymentAddress = settings.merchantLtcAddress;
    paymentNetwork = settings.merchantLtcNetwork;
    paymentToken = settings.merchantLtcToken;
  } else if (method === 'USDT-BEP20' && settings.merchantUsdtBep20Address) {
    paymentAddress = settings.merchantUsdtBep20Address;
    paymentNetwork = settings.merchantUsdtBep20Network;
    paymentToken = settings.merchantUsdtBep20Token;
  }

  const order = {
    id: 'o_' + crypto.randomBytes(6).toString('hex'),
    productId: product.id,
    productName: product.name,
    unitPrice: product.price,
    quantity: qty,
    total: +(product.price * qty).toFixed(2),
    currency: product.currency,
    contact: {
      telegram: (data.telegram || '').toString().trim(),
      whatsapp: (data.whatsapp || '').toString().trim(),
      email: (data.email || '').toString().trim()
    },
    paymentMethod: method,
    paymentAddress: paymentAddress,
    paymentNetwork: paymentNetwork,
    paymentToken: paymentToken,
    // v2.1: paymentAmount is the converted amount in the payment currency (if different from product currency)
    // If not provided, falls back to the product total (no conversion)
    paymentAmount: data.paymentAmount != null ? Number(data.paymentAmount) : +(product.price * qty).toFixed(6),
    txHash: (data.txHash || '').toString().trim(),
    note: (data.note || '').toString().slice(0, 500),
    status: 'pending', // pending | paid | fulfilled | cancelled | expired
    createdAt: Date.now(),
    updatedAt: Date.now(),
    expiresAt: Date.now() + 1000 * 60 * 60 * 1 // 1 hour to pay
  };
  orders.unshift(order);
  bump();
  return order;
}

function updateOrderStatus(id, status, note) {
  const o = findOrder(id);
  if (!o) return null;
  const allowed = ['pending', 'paid', 'fulfilled', 'cancelled', 'expired'];
  if (!allowed.includes(status)) return null;
  o.status = status;
  if (note !== undefined) o.note = note.slice(0, 500);
  o.updatedAt = Date.now();
  bump();
  return o;
}

function expireStaleOrders() {
  const now = Date.now();
  let changed = false;
  for (const o of orders) {
    if (o.status === 'pending' && o.expiresAt && o.expiresAt < now) {
      o.status = 'expired';
      o.updatedAt = now;
      changed = true;
    }
  }
  if (changed) bump();
  return changed;
}

function createTicket(data) {
  const t = {
    id: 't_' + crypto.randomBytes(6).toString('hex'),
    subject: (data.subject || 'No subject').toString().slice(0, 200),
    message: (data.message || '').toString().slice(0, 4000),
    orderId: (data.orderId || '').toString().trim(),
    contact: {
      telegram: (data.telegram || '').toString().trim(),
      whatsapp: (data.whatsapp || '').toString().trim(),
      email: (data.email || '').toString().trim()
    },
    status: 'open', // open | replied | closed
    reply: '',
    createdAt: Date.now(),
    updatedAt: Date.now()
  };
  tickets.unshift(t);
  bump();
  return t;
}

function updateTicket(id, patch) {
  const t = findTicket(id);
  if (!t) return null;
  if (patch.status) t.status = patch.status;
  if (patch.reply !== undefined) t.reply = patch.reply.slice(0, 4000);
  t.updatedAt = Date.now();
  bump();
  return t;
}

function updateSettings(patch) {
  if (patch.googleSheetUrl !== undefined) settings.googleSheetUrl = patch.googleSheetUrl.trim();
  if (patch.merchantUsdcAddress !== undefined) settings.merchantUsdcAddress = patch.merchantUsdcAddress.trim();
  if (patch.merchantUsdcNetwork !== undefined) settings.merchantUsdcNetwork = patch.merchantUsdcNetwork.trim();
  if (patch.merchantUsdcToken !== undefined) settings.merchantUsdcToken = patch.merchantUsdcToken.trim();
  if (patch.merchantLtcAddress !== undefined) settings.merchantLtcAddress = patch.merchantLtcAddress.trim();
  if (patch.merchantUsdtBep20Address !== undefined) settings.merchantUsdtBep20Address = patch.merchantUsdtBep20Address.trim();
  // v1.2 branding + content
  if (patch.storeName !== undefined) settings.storeName = patch.storeName.slice(0, 60);
  if (patch.storeTagline !== undefined) settings.storeTagline = patch.storeTagline.slice(0, 200);
  if (patch.storeLogo !== undefined) settings.storeLogo = patch.storeLogo.slice(0, 200);
  if (patch.heroImage !== undefined) settings.heroImage = patch.heroImage.slice(0, 500);
  if (patch.heroTitle !== undefined) settings.heroTitle = patch.heroTitle.slice(0, 200);
  if (patch.heroBody !== undefined) settings.heroBody = patch.heroBody.slice(0, 1000);
  if (patch.marqueeText !== undefined) settings.marqueeText = patch.marqueeText.slice(0, 500);
  if (patch.footerNoRefundText !== undefined) settings.footerNoRefundText = patch.footerNoRefundText.slice(0, 500);
  // v1.2 admin contact
  if (patch.adminTelegram !== undefined) settings.adminTelegram = patch.adminTelegram.trim().slice(0, 80);
  if (patch.adminWhatsapp !== undefined) settings.adminWhatsapp = patch.adminWhatsapp.trim().slice(0, 30);
  if (patch.adminEmail !== undefined) settings.adminEmail = patch.adminEmail.trim().slice(0, 120);
  // v1.2 auto-payment config
  if (patch.autoFulfillOnVerify !== undefined) settings.autoFulfillOnVerify = !!patch.autoFulfillOnVerify;
  if (patch.polygonscanApiKey !== undefined) settings.polygonscanApiKey = patch.polygonscanApiKey.trim();
  if (patch.bscscanApiKey !== undefined) settings.bscscanApiKey = patch.bscscanApiKey.trim();
  // v2.0 SMTP config (admin-settable)
  if (patch.smtpHost !== undefined) settings.smtpHost = patch.smtpHost.trim();
  if (patch.smtpPort !== undefined) settings.smtpPort = String(patch.smtpPort).trim();
  if (patch.smtpSecure !== undefined) settings.smtpSecure = !!patch.smtpSecure;
  if (patch.smtpUser !== undefined) settings.smtpUser = patch.smtpUser.trim();
  if (patch.smtpPassword !== undefined) settings.smtpPassword = patch.smtpPassword; // don't trim passwords
  if (patch.smtpFrom !== undefined) settings.smtpFrom = patch.smtpFrom.trim();
  // v2.0 Telegram bot token (admin-settable)
  if (patch.telegramBotToken !== undefined) settings.telegramBotToken = patch.telegramBotToken.trim();
  // v2.1: Master payment toggle
  if (patch.paymentsEnabled !== undefined) settings.paymentsEnabled = !!patch.paymentsEnabled;
  // v2.2.1: Per-payment-method toggles
  if (patch.usdcEnabled !== undefined) settings.usdcEnabled = !!patch.usdcEnabled;
  if (patch.ltcEnabled !== undefined) settings.ltcEnabled = !!patch.ltcEnabled;
  if (patch.usdtEnabled !== undefined) settings.usdtEnabled = !!patch.usdtEnabled;
  // v2.2.1: Admin password (can be set from admin UI OR from Google Sheet)
  if (patch.adminPassword !== undefined) {
    const pw = String(patch.adminPassword).trim();
    if (pw) settings.adminPassword = pw;
  }
  bump();
  return settings;
}

// ---------- bulk replace (used when Google Sheets returns the canonical state) ----------
// v2.2.1 FIX: Don't blindly merge ALL Sheet settings into local settings.
// Only merge specific keys that are meant to come from the Sheet.
// Admin-UI-managed settings (SMTP, Telegram, payments toggle, wallets, branding, etc.)
// are NEVER overwritten by Sheet values — this fixes the "Settings breaks after Sheet pull" bug.
// The ONLY setting that CAN come from the Sheet is `adminPassword` (for password reset).
function replaceAll(data) {
  if (Array.isArray(data.products)) products = data.products;
  if (Array.isArray(data.orders)) orders = data.orders;
  if (Array.isArray(data.tickets)) tickets = data.tickets;
  if (Array.isArray(data.categories)) categories = data.categories;
  if (data.settings && typeof data.settings === 'object') {
    // v2.2.1: Only pull adminPassword from Sheet (for password reset feature)
    // Everything else stays as admin-UI-set / env-var defaults
    if (data.settings.adminPassword !== undefined && String(data.settings.adminPassword).trim()) {
      settings.adminPassword = String(data.settings.adminPassword).trim();
    }
    // Also allow googleSheetUrl to come back from the Sheet (self-reference)
    if (data.settings.googleSheetUrl) {
      settings.googleSheetUrl = String(data.settings.googleSheetUrl).trim();
    }
    // Do NOT merge other keys — they're managed via the admin UI
  }
  bump();
}

// ---------- dashboard stats (computed) ----------
function stats() {
  expireStaleOrders();
  const totalSales = orders
    .filter(o => o.status === 'paid' || o.status === 'fulfilled')
    .reduce((s, o) => s + o.total, 0);
  const pending = orders.filter(o => o.status === 'pending').length;
  const paid = orders.filter(o => o.status === 'paid').length;
  const fulfilled = orders.filter(o => o.status === 'fulfilled').length;
  const cancelled = orders.filter(o => o.status === 'cancelled').length;
  const expired = orders.filter(o => o.status === 'expired').length;
  const openTickets = tickets.filter(t => t.status === 'open').length;
  const lowStock = products.filter(p => p.active && p.stock > 0 && p.stock <= 5).length;
  const outOfStock = products.filter(p => p.active && p.stock <= 0).length;
  const activeProducts = products.filter(p => p.active).length;

  // last 7 days sales series
  const days = 7;
  const series = [];
  const now = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - i);
    const next = new Date(d);
    next.setDate(d.getDate() + 1);
    const dayTotal = orders
      .filter(o => (o.status === 'paid' || o.status === 'fulfilled')
                && o.createdAt >= d.getTime()
                && o.createdAt < next.getTime())
      .reduce((s, o) => s + o.total, 0);
    series.push({ date: d.toISOString().slice(5, 10), total: +dayTotal.toFixed(2) });
  }

  return {
    totalSales: +totalSales.toFixed(2),
    currency: 'USDC',
    orders: { pending, paid, fulfilled, cancelled, expired, total: orders.length },
    tickets: { open: openTickets, total: tickets.length },
    products: { active: activeProducts, lowStock, outOfStock, total: products.length },
    series
  };
}

// ---------- sync snapshot ----------
// Returns only what changed since `sinceVersion`, or everything if sinceVersion is 0/missing.
function snapshot(sinceVersion) {
  const changed = !sinceVersion || sinceVersion < stateVersion;
  if (!changed) {
    return { changed: false, version: stateVersion, timestamp: lastSyncTimestamp };
  }
  return {
    changed: true,
    version: stateVersion,
    timestamp: lastSyncTimestamp,
    products,
    orders,
    tickets,
    settings: {
      appVersion: settings.appVersion,
      paymentsEnabled: settings.paymentsEnabled,
      usdcEnabled: settings.usdcEnabled,
      ltcEnabled: settings.ltcEnabled,
      usdtEnabled: settings.usdtEnabled,
      storeName: settings.storeName,
      storeTagline: settings.storeTagline,
      storeLogo: settings.storeLogo,
      heroImage: settings.heroImage,
      heroTitle: settings.heroTitle,
      heroBody: settings.heroBody,
      marqueeText: settings.marqueeText,
      footerNoRefundText: settings.footerNoRefundText,
      adminTelegram: settings.adminTelegram,
      adminWhatsapp: settings.adminWhatsapp,
      adminEmail: settings.adminEmail,
      merchantUsdcAddress: settings.merchantUsdcAddress,
      merchantUsdcNetwork: settings.merchantUsdcNetwork,
      merchantUsdcToken: settings.merchantUsdcToken,
      merchantLtcAddress: settings.merchantLtcAddress,
      merchantLtcNetwork: settings.merchantLtcNetwork,
      merchantLtcToken: settings.merchantLtcToken,
      merchantUsdtBep20Address: settings.merchantUsdtBep20Address,
      merchantUsdtBep20Network: settings.merchantUsdtBep20Network,
      merchantUsdtBep20Token: settings.merchantUsdtBep20Token,
      autoFulfillOnVerify: settings.autoFulfillOnVerify,
      futurePaymentMethods: settings.futurePaymentMethods
    },
    categories,
    stats: stats()
  };
}

module.exports = {
  APP_VERSION,
  seed,
  getProducts, getOrders, getTickets, getSettings, getCategories,
  getVersion, getLastSync, getAppVersion,
  findProduct, findOrder, findTicket, findTicketsByContact,
  addProduct, updateProduct, deleteProduct, duplicateProduct,
  addCategory, deleteCategory, renameCategory,
  createOrder, updateOrderStatus, expireStaleOrders,
  createTicket, updateTicket,
  updateSettings, replaceAll,
  stats, snapshot
};
