// server.js
// MIDAS MARKET v2.0 - Lightweight PWA online store
// - Customer store at /            (public)
// - Admin dashboard at /admin.html (login required for API)
// - Multi-crypto checkout: USDC (Polygon), LTC, USDT (BEP20)
// - Google Sheets backend via Apps Script URL (configurable from admin)
// - 5-second background sync that preserves input fields (delta snapshot)
// - Product image upload + store logo upload (multer)
// - Cart (client-side localStorage)
// - Quick view modal with quantity selector + add to cart
// - Ticket submission from quick view + bottom of page + contact popup
// - Admin contact popup with Telegram QR + click-to-copy
// - In-stock / out-of-stock badge + filter
// - Marquee warning banner (no refund policy)
// - Auto payment verification (lib/payments.js) + auto-delivery (lib/notify.js)
// - New-order notification sound + Web Notification
// - Product duplicate button + Category management (CRUD)
// v2.0:
// - compression middleware (gzip) for all responses
// - in-memory rate limiter on /api/orders + /api/tickets (5 per minute per IP)
// - /api/qr endpoint (local QR generation via qrcode pkg - no external API)
// - /api/apps-script endpoint (serves Code.gs source for copy/download from admin)
// - /api/order-tracking (public customer order lookup)
// - notify.bindStore(store) so admin-set SMTP/Telegram config takes effect
// - Split-deployable: same server works for monolithic (Render) OR API-only (Netlify hosts static)

require('dotenv').config();

const express = require('express');
const cookieParser = require('cookie-parser');
const cors = require('cors');
const compression = require('compression');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const QRCode = require('qrcode');

const store = require('./lib/store');
const sheets = require('./lib/sheets');
const auth = require('./lib/auth');
const payments = require('./lib/payments');
const notify = require('./lib/notify');

const app = express();
const PORT = process.env.PORT || 3030;

// ---------- middleware ----------
app.use(compression()); // v2.0: gzip all responses
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use(cors({ origin: process.env.CORS_ORIGIN || '*', credentials: true }));

// v2.2.1 FIX: Allow iframe embedding from Netlify (and any origin)
// Without this, browsers may block the iframe or drop the connection
app.use((req, res, next) => {
  // Remove any existing X-Frame-Options that Render's platform might add
  res.removeHeader('X-Frame-Options');
  // Explicitly allow iframe embedding from any origin
  res.setHeader('Content-Security-Policy', 'frame-ancestors *');
  next();
});

// simple request logger (skip static assets to keep logs clean)
app.use((req, res, next) => {
  if (!req.path.startsWith('/assets') && !req.path.endsWith('.css') && !req.path.endsWith('.js') && !req.path.endsWith('.svg') && !req.path.endsWith('.png')) {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
  }
  next();
});

// ---------- static files ----------
// Ensure public/uploads exists for product images
const UPLOAD_DIR = path.join(__dirname, 'public', 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

app.use(express.static(path.join(__dirname, 'public'), {
  maxAge: '1h',
  setHeaders: (res, p) => {
    // Never cache service worker or manifest
    if (p.endsWith('sw.js') || p.endsWith('manifest.json')) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    }
  }
}));

// ---------- multer config for product image uploads ----------
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, UPLOAD_DIR),
    filename: (req, file, cb) => {
      const rand = crypto.randomBytes(8).toString('hex');
      const ext = (path.extname(file.originalname) || '').toLowerCase().slice(0, 8);
      // Whitelist extensions only - reject anything else
      const allowed = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.svg'];
      const safeExt = allowed.includes(ext) ? ext : '.png';
      cb(null, `prod-${Date.now()}-${rand}${safeExt}`);
    }
  }),
  limits: { fileSize: 4 * 1024 * 1024 } // 4 MB max
});

// ---------- auth helpers ----------
function requireAuth(req, res, next) {
  const token = req.cookies && req.cookies.midas_admin_session;
  if (!auth.validateSession(token)) {
    return res.status(401).json({ ok: false, error: 'unauthorized' });
  }
  next();
}

// ---------- v2.0: in-memory rate limiter ----------
// 5 requests per minute per IP for order + ticket creation (anti-spam)
const RATE_LIMIT = { windowMs: 60_000, max: 5, buckets: new Map() };
function rateLimit(req, res, next) {
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const now = Date.now();
  let bucket = RATE_LIMIT.buckets.get(ip);
  if (!bucket || bucket.resetAt < now) {
    bucket = { count: 0, resetAt: now + RATE_LIMIT.windowMs };
    RATE_LIMIT.buckets.set(ip, bucket);
  }
  bucket.count++;
  if (bucket.count > RATE_LIMIT.max) {
    return res.status(429).json({
      ok: false,
      error: 'Too many requests. Please wait ' + Math.ceil((bucket.resetAt - now) / 1000) + 's.'
    });
  }
  next();
}
// Clean expired buckets every 5 minutes
setInterval(() => {
  const now = Date.now();
  for (const [ip, b] of RATE_LIMIT.buckets) if (b.resetAt < now) RATE_LIMIT.buckets.delete(ip);
}, 5 * 60_000);

// ---------- public APIs ----------

// v2.0: Local QR code generation (no external API dependency)
// GET /api/qr?data=<text>&size=200  -> returns PNG image
app.get('/api/qr', async (req, res) => {
  const data = (req.query.data || '').toString();
  const size = Math.min(400, Math.max(80, Number(req.query.size) || 200));
  if (!data) return res.status(400).type('text').send('missing data param');
  try {
    const png = await QRCode.toBuffer(data, { width: size, margin: 1, errorCorrectionLevel: 'M' });
    res.set('Content-Type', 'image/png');
    res.set('Cache-Control', 'public, max-age=86400'); // cache 24h - QRs are static
    return res.send(png);
  } catch (e) {
    return res.status(500).type('text').send('QR generation failed');
  }
});

// v2.0: Serve the Apps Script source so admin can copy/download from the dashboard
app.get('/api/apps-script', (req, res) => {
  const dl = req.query.download === '1';
  try {
    const src = fs.readFileSync(path.join(__dirname, 'apps-script/Code.gs'), 'utf8');
    if (dl) {
      res.set('Content-Type', 'application/javascript');
      res.set('Content-Disposition', 'attachment; filename="Code.gs"');
      return res.send(src);
    }
    res.json({ ok: true, source: src, length: src.length });
  } catch (e) {
    res.status(500).json({ ok: false, error: 'Could not read Code.gs: ' + String(e.message) });
  }
});

// v2.0: Public order tracking - buyer enters order ID + at least part of a contact
// Helper: mask a contact string so the public tracking response doesn't leak PII
function maskContact(v) {
  if (!v) return '';
  if (v.length <= 4) return v[0] + '***';
  // For emails like foo@bar.com: keep first 2 chars + *** + the @domain part
  if (v.includes('@') && v.indexOf('@') > 2) {
    return v.slice(0, 2) + '***' + v.slice(v.indexOf('@'));
  }
  // For telegram handles like @username: keep @fir*** + last 3 chars
  if (v.startsWith('@')) {
    return v.slice(0, 4) + '***' + v.slice(-3);
  }
  // For phone numbers: keep first 3 + **** + last 3
  return v.slice(0, 3) + '****' + v.slice(-3);
}
// GET /api/order-tracking?id=<orderId>&contact=<partial>
app.get('/api/order-tracking', (req, res) => {
  const id = (req.query.id || '').toString().trim();
  const contact = (req.query.contact || '').toString().trim().toLowerCase();
  if (!id) return res.status(400).json({ ok: false, error: 'order id required' });
  const order = store.findOrder(id);
  if (!order) return res.status(404).json({ ok: false, error: 'order not found' });
  const oc = order.contact || {};
  // Verify the contact matches (at least partial - buyer enters their tg/wa/email)
  if (contact) {
    const matches = [oc.telegram, oc.whatsapp, oc.email].some(v =>
      v && v.toLowerCase().includes(contact)
    );
    if (!matches) return res.status(403).json({ ok: false, error: 'contact does not match this order' });
  }
  // Return a safe subset (no paymentAddress, no full contact - masked)
  res.json({
    ok: true,
    order: {
      id: order.id,
      productName: order.productName,
      quantity: order.quantity,
      total: order.total,
      currency: order.currency,
      paymentMethod: order.paymentMethod,
      status: order.status,
      createdAt: order.createdAt,
      updatedAt: order.updatedAt,
      note: order.note,
      contactMasked: {
        telegram: maskContact(oc.telegram),
        whatsapp: maskContact(oc.whatsapp),
        email: maskContact(oc.email)
      }
    }
  });
});

// Public (existing) - now with rate limit on POST

// Version (public)
app.get('/api/version', (req, res) => {
  res.json({ ok: true, version: store.getAppVersion() });
});

// v2.1: Real-time crypto prices via CoinGecko (cached 60s server-side)
// Returns USD prices for USDC, LTC, USDT - used for currency conversion at checkout
let pricesCache = { data: null, at: 0 };
const COINGECKO_IDS = { 'USDC': 'usd-coin', 'LTC': 'litecoin', 'USDT': 'tether' };
app.get('/api/prices', async (req, res) => {
  const now = Date.now();
  if (pricesCache.data && (now - pricesCache.at) < 60_000) {
    return res.json({ ok: true, prices: pricesCache.data, cached: true, fetchedAt: pricesCache.at });
  }
  try {
    const fetch = (...args) => import('node-fetch').then(({ default: f }) => f(...args));
    const url = 'https://api.coingecko.com/api/v3/simple/price?ids=usd-coin,litecoin,tether&vs_currencies=usd';
    const r = await fetch(url, { headers: { 'Accept': 'application/json' } });
    if (!r.ok) throw new Error('CoinGecko HTTP ' + r.status);
    const data = await r.json();
    // Map to our token names: { USDC: 1.0, LTC: 85.5, USDT: 1.0 }
    const prices = {};
    for (const [token, id] of Object.entries(COINGECKO_IDS)) {
      if (data[id] && data[id].usd) prices[token] = data[id].usd;
    }
    // Fallback: if CoinGecko didn't return something, use sane defaults
    if (!prices.USDC) prices.USDC = 1.0;
    if (!prices.USDT) prices.USDT = 1.0;
    if (!prices.LTC) prices.LTC = 80.0; // rough fallback
    pricesCache = { data: prices, at: now };
    res.json({ ok: true, prices, cached: false, fetchedAt: now });
  } catch (e) {
    // Return fallback prices if CoinGecko is unreachable
    const fallback = { USDC: 1.0, LTC: 80.0, USDT: 1.0 };
    res.json({ ok: true, prices: fallback, cached: false, error: 'fallback: ' + String(e.message) });
  }
});

// v2.1: Public ticket tracking - buyer enters any contact info they submitted
app.get('/api/ticket-tracking', (req, res) => {
  const contact = (req.query.contact || '').toString().trim();
  if (!contact || contact.length < 2) {
    return res.status(400).json({ ok: false, error: 'enter at least 2 characters of your contact info' });
  }
  const tickets = store.findTicketsByContact(contact);
  res.json({ ok: true, tickets, count: tickets.length });
});

// Settings the storefront needs (no secrets)
app.get('/api/settings', (req, res) => {
  const s = store.getSettings();
  res.json({
    ok: true,
    settings: {
      appVersion: s.appVersion,
      paymentsEnabled: s.paymentsEnabled,
      usdcEnabled: s.usdcEnabled,
      ltcEnabled: s.ltcEnabled,
      usdtEnabled: s.usdtEnabled,
      storeName: s.storeName,
      storeTagline: s.storeTagline,
      storeLogo: s.storeLogo,
      heroImage: s.heroImage,
      heroTitle: s.heroTitle,
      heroBody: s.heroBody,
      marqueeText: s.marqueeText,
      footerNoRefundText: s.footerNoRefundText,
      adminTelegram: s.adminTelegram,
      adminWhatsapp: s.adminWhatsapp,
      adminEmail: s.adminEmail,
      merchantUsdcAddress: s.merchantUsdcAddress,
      merchantUsdcNetwork: s.merchantUsdcNetwork,
      merchantUsdcToken: s.merchantUsdcToken,
      merchantLtcAddress: s.merchantLtcAddress,
      merchantLtcNetwork: s.merchantLtcNetwork,
      merchantLtcToken: s.merchantLtcToken,
      merchantUsdtBep20Address: s.merchantUsdtBep20Address,
      merchantUsdtBep20Network: s.merchantUsdtBep20Network,
      merchantUsdtBep20Token: s.merchantUsdtBep20Token,
      futurePaymentMethods: s.futurePaymentMethods
    },
    categories: store.getCategories()
  });
});

// Public product list (only active products, sorted newest-first by default)
app.get('/api/products', (req, res) => {
  let list = store.getProducts().filter(p => p.active !== false);
  const sort = (req.query.sort || 'new').toString();
  if (sort === 'price_asc') list.sort((a, b) => a.price - b.price);
  else if (sort === 'price_desc') list.sort((a, b) => b.price - a.price);
  else if (sort === 'name') list.sort((a, b) => a.name.localeCompare(b.name));
  else list.sort((a, b) => b.createdAt - a.createdAt); // newest
  res.json({ ok: true, products: list });
});

// 5-second sync endpoint (public; admin gets richer data after auth)
// Client sends ?since=<version>; server returns delta only.
app.get('/api/sync', (req, res) => {
  const since = Number(req.query.since) || 0;
  const token = req.cookies && req.cookies.midas_admin_session;
  const isAdmin = auth.validateSession(token);
  const snap = store.snapshot(since);

  if (!snap.changed) {
    return res.json({ ok: true, changed: false, version: snap.version, timestamp: snap.timestamp });
  }

  // Public sync only sees active products + the public settings + categories.
  if (!isAdmin) {
    return res.json({
      ok: true,
      changed: true,
      version: snap.version,
      timestamp: snap.timestamp,
      products: snap.products.filter(p => p.active !== false),
      settings: snap.settings,
      categories: snap.categories,
      // do NOT leak orders/tickets/stats to the public
    });
  }

  // Admin sync sees everything.
  return res.json({
    ok: true,
    changed: true,
    version: snap.version,
    timestamp: snap.timestamp,
    products: snap.products,
    orders: snap.orders,
    tickets: snap.tickets,
    settings: snap.settings,
    categories: snap.categories,
    stats: snap.stats,
    sheetConnected: !!store.getSettings().googleSheetUrl,
    sheetStatus: sheets.getStatus(),
    notifyConfigured: notify.isConfigured()
  });
});

// Create order (public - customer checkout)
app.post('/api/orders', rateLimit, async (req, res) => {
  // v2.1: check paymentsEnabled guard
  if (!store.getSettings().paymentsEnabled) {
    return res.status(403).json({ ok: false, error: 'Payments are temporarily disabled by the admin. Please try again later.' });
  }
  const { productId, quantity, telegram, whatsapp, email, txHash, note, paymentMethod, paymentAmount } = req.body || {};
  if (!productId) return res.status(400).json({ ok: false, error: 'productId required' });

  // at least one contact required
  const hasContact = (telegram && telegram.trim()) || (whatsapp && whatsapp.trim()) || (email && email.trim());
  if (!hasContact) {
    return res.status(400).json({ ok: false, error: 'At least one contact is required (Telegram, WhatsApp, or email).' });
  }

  const order = store.createOrder({ productId, quantity, telegram, whatsapp, email, txHash, note, paymentMethod, paymentAmount });
  if (!order) return res.status(404).json({ ok: false, error: 'product not found' });

  // push to Google Sheet (fire-and-forget)
  sheets.pushToSheet(store, 'upsertOrder', { order });

  // v1.2: fire admin notification (email + Telegram, if configured)
  try {
    const product = store.findProduct(order.productId);
    notify.onNewOrder(order, product);
  } catch (e) { console.warn('[notify] onNewOrder failed:', String(e)); }

  res.json({ ok: true, order });
});

// v2.1: Cart checkout - creates one order per cart item, all with the same paymentMethod + contact + txHash
// The client calculates converted amounts using /api/prices and sends paymentAmount per item.
app.post('/api/cart/checkout', rateLimit, async (req, res) => {
  if (!store.getSettings().paymentsEnabled) {
    return res.status(403).json({ ok: false, error: 'Payments are temporarily disabled.' });
  }
  const { items, paymentMethod, telegram, whatsapp, email, txHash, note } = req.body || {};
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ ok: false, error: 'items array required' });
  }
  const hasContact = (telegram && telegram.trim()) || (whatsapp && whatsapp.trim()) || (email && email.trim());
  if (!hasContact) {
    return res.status(400).json({ ok: false, error: 'At least one contact is required.' });
  }
  const createdOrders = [];
  for (const item of items) {
    const order = store.createOrder({
      productId: item.productId,
      quantity: item.quantity,
      telegram, whatsapp, email, txHash, note,
      paymentMethod,
      paymentAmount: item.paymentAmount  // pre-converted amount in the payment currency
    });
    if (order) {
      createdOrders.push(order);
      sheets.pushToSheet(store, 'upsertOrder', { order });
      try {
        const product = store.findProduct(order.productId);
        notify.onNewOrder(order, product);
      } catch (e) {}
    }
  }
  res.json({ ok: true, orders: createdOrders, count: createdOrders.length });
});

// Submit a support ticket (public)
app.post('/api/tickets', rateLimit, async (req, res) => {
  const { subject, message, orderId, telegram, whatsapp, email } = req.body || {};
  if (!subject || !message) {
    return res.status(400).json({ ok: false, error: 'subject and message required' });
  }
  const hasContact = (telegram && telegram.trim()) || (whatsapp && whatsapp.trim()) || (email && email.trim());
  if (!hasContact) {
    return res.status(400).json({ ok: false, error: 'At least one contact is required.' });
  }
  const t = store.createTicket({ subject, message, orderId, telegram, whatsapp, email });
  sheets.pushToSheet(store, 'upsertTicket', { ticket: t });
  res.json({ ok: true, ticket: t });
});

// ---------- admin auth ----------

app.post('/api/admin/login', (req, res) => {
  const { username, password } = req.body || {};
  if (!auth.checkCredentials(username, password)) {
    return res.status(401).json({ ok: false, error: 'invalid credentials' });
  }
  const token = auth.createSession();
  res.cookie('midas_admin_session', token, {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: auth.SESSION_TTL_MS,
    // secure: true // enable in production behind HTTPS
  });
  res.json({ ok: true });
});

app.post('/api/admin/logout', (req, res) => {
  const token = req.cookies && req.cookies.midas_admin_session;
  auth.destroySession(token);
  res.clearCookie('midas_admin_session');
  res.json({ ok: true });
});

app.get('/api/admin/me', (req, res) => {
  const token = req.cookies && req.cookies.midas_admin_session;
  if (auth.validateSession(token)) return res.json({ ok: true, username: process.env.ADMIN_USERNAME || 'admin' });
  res.status(401).json({ ok: false });
});

// ---------- admin APIs (auth required) ----------

// Admin product list (includes inactive)
app.get('/api/admin/products', requireAuth, (req, res) => {
  res.json({ ok: true, products: store.getProducts() });
});

app.post('/api/admin/products', requireAuth, async (req, res) => {
  const p = store.addProduct(req.body || {});
  sheets.pushToSheet(store, 'upsertProduct', { product: p });
  res.json({ ok: true, product: p });
});

app.put('/api/admin/products/:id', requireAuth, async (req, res) => {
  const p = store.updateProduct(req.params.id, req.body || {});
  if (!p) return res.status(404).json({ ok: false, error: 'not found' });
  sheets.pushToSheet(store, 'upsertProduct', { product: p });
  res.json({ ok: true, product: p });
});

app.delete('/api/admin/products/:id', requireAuth, async (req, res) => {
  const ok = store.deleteProduct(req.params.id);
  sheets.pushToSheet(store, 'deleteProduct', { id: req.params.id });
  res.json({ ok });
});

// Admin product image upload (multipart/form-data, field name "image")
// Returns the relative URL path that should be saved on the product.
app.post('/api/admin/upload', requireAuth, upload.single('image'), (req, res) => {
  if (!req.file) return res.status(400).json({ ok: false, error: 'no file uploaded (field name must be "image")' });
  const relPath = 'uploads/' + req.file.filename;
  res.json({
    ok: true,
    path: relPath,
    url: '/' + relPath,
    filename: req.file.filename,
    size: req.file.size,
    mimetype: req.file.mimetype
  });
});

// v1.2: Store logo upload (same handler, just a different logical name)
app.post('/api/admin/upload-logo', requireAuth, upload.single('image'), (req, res) => {
  if (!req.file) return res.status(400).json({ ok: false, error: 'no file uploaded' });
  const relPath = 'uploads/' + req.file.filename;
  // Persist the logo path in settings
  store.updateSettings({ storeLogo: relPath });
  sheets.pushToSheet(store, 'setSettings', { settings: store.getSettings() });
  res.json({ ok: true, path: relPath, url: '/' + relPath });
});

// v1.2: Duplicate a product
app.post('/api/admin/products/:id/duplicate', requireAuth, async (req, res) => {
  const copy = store.duplicateProduct(req.params.id);
  if (!copy) return res.status(404).json({ ok: false, error: 'not found' });
  sheets.pushToSheet(store, 'upsertProduct', { product: copy });
  res.json({ ok: true, product: copy });
});

// v1.2: Categories CRUD
app.get('/api/admin/categories', requireAuth, (req, res) => {
  res.json({ ok: true, categories: store.getCategories() });
});
app.post('/api/admin/categories', requireAuth, async (req, res) => {
  const name = store.addCategory(req.body && req.body.name);
  if (!name) return res.status(400).json({ ok: false, error: 'invalid or duplicate category name' });
  // Push categories to sheet (store the whole list as a setting-like value)
  sheets.pushToSheet(store, 'setCategories', { categories: store.getCategories() });
  res.json({ ok: true, categories: store.getCategories() });
});
app.put('/api/admin/categories/:oldName', requireAuth, async (req, res) => {
  const ok = store.renameCategory(req.params.oldName, req.body && req.body.newName);
  if (!ok) return res.status(400).json({ ok: false, error: 'rename failed' });
  sheets.pushToSheet(store, 'setCategories', { categories: store.getCategories() });
  // Also push affected products
  store.getProducts().filter(p => p.category === (req.body && req.body.newName)).forEach(p => {
    sheets.pushToSheet(store, 'upsertProduct', { product: p });
  });
  res.json({ ok: true, categories: store.getCategories() });
});
app.delete('/api/admin/categories/:name', requireAuth, async (req, res) => {
  const ok = store.deleteCategory(req.params.name);
  sheets.pushToSheet(store, 'setCategories', { categories: store.getCategories() });
  res.json({ ok });
});

// v1.2: Verify a specific order's payment on demand
app.post('/api/admin/orders/:id/verify-payment', requireAuth, async (req, res) => {
  const order = store.findOrder(req.params.id);
  if (!order) return res.status(404).json({ ok: false, error: 'order not found' });
  const result = await payments.verifyOrderPayment(order, store.getSettings());
  if (result.ok) {
    const updated = store.updateOrderStatus(order.id, 'paid',
      'Verified: ' + result.amount + ' ' + result.token + ' received');
    if (updated) {
      sheets.pushToSheet(store, 'upsertOrder', { order: updated });
      const product = store.findProduct(order.productId);
      if (store.getSettings().autoFulfillOnVerify && product && product.autoDeliver) {
        const fulfilled = store.updateOrderStatus(order.id, 'fulfilled', 'Auto-delivered');
        if (fulfilled) {
          sheets.pushToSheet(store, 'upsertOrder', { order: fulfilled });
          notify.onOrderFulfilled(fulfilled, product);
        }
      } else {
        notify.onOrderPaid(updated, product);
      }
    }
  }
  res.json({ ok: result.ok, reason: result.reason, amount: result.amount, token: result.token });
});

// v1.2: Sheet status (debug endpoint)
app.get('/api/admin/sheet-status', requireAuth, (req, res) => {
  res.json({ ok: true, status: sheets.getStatus(), url: store.getSettings().googleSheetUrl });
});

// v1.2: Test notification config (email + telegram)
app.post('/api/admin/notify-test', requireAuth, async (req, res) => {
  const { toEmail, toChatId } = req.body || {};
  const results = await notify.sendTest(toEmail, toChatId);
  res.json({ ok: true, results, configured: notify.isConfigured() });
});

// Admin orders
app.get('/api/admin/orders', requireAuth, (req, res) => {
  res.json({ ok: true, orders: store.getOrders() });
});

app.put('/api/admin/orders/:id/status', requireAuth, async (req, res) => {
  const { status, note } = req.body || {};
  const o = store.updateOrderStatus(req.params.id, status, note);
  if (!o) return res.status(404).json({ ok: false, error: 'not found' });
  sheets.pushToSheet(store, 'upsertOrder', { order: o });
  res.json({ ok: true, order: o });
});

// Admin tickets
app.get('/api/admin/tickets', requireAuth, (req, res) => {
  res.json({ ok: true, tickets: store.getTickets() });
});

app.put('/api/admin/tickets/:id', requireAuth, async (req, res) => {
  const t = store.updateTicket(req.params.id, req.body || {});
  if (!t) return res.status(404).json({ ok: false, error: 'not found' });
  sheets.pushToSheet(store, 'upsertTicket', { ticket: t });
  res.json({ ok: true, ticket: t });
});

// Admin dashboard stats
app.get('/api/admin/stats', requireAuth, (req, res) => {
  res.json({ ok: true, stats: store.stats() });
});

// Admin settings (includes the googleSheetUrl secret)
app.get('/api/admin/settings', requireAuth, (req, res) => {
  res.json({ ok: true, settings: store.getSettings() });
});

app.put('/api/admin/settings', requireAuth, async (req, res) => {
  const s = store.updateSettings(req.body || {});
  sheets.pushToSheet(store, 'setSettings', { settings: s });
  res.json({ ok: true, settings: s });
});

// Manually trigger a pull from Google Sheet
app.post('/api/admin/sync-now', requireAuth, async (req, res) => {
  const r = await sheets.pullAll(store);
  res.json({ ok: r.ok, error: r.error, reason: r.reason });
});

// Manually push the whole in-memory state to the sheet
app.post('/api/admin/push-all', requireAuth, async (req, res) => {
  const all = {
    products: store.getProducts(),
    orders: store.getOrders(),
    tickets: store.getTickets(),
    settings: store.getSettings()
  };
  // Apps Script endpoint expects a 'replaceAll' action; the script handles bulk.
  const r = await sheets.pushToSheet(store, 'replaceAll', all);
  res.json({ ok: r.ok, error: r.error });
});

// ---------- SPA / fallback ----------
// Always serve index.html for unknown non-API, non-asset routes so the PWA
// works even if someone refreshes /something-weird.
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  const file = path.join(__dirname, 'public', req.path);
  if (fs.existsSync(file) && fs.statSync(file).isFile()) return res.sendFile(file);
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ---------- error handler ----------
app.use((err, req, res, next) => {
  console.error('[error]', err);
  res.status(500).json({ ok: false, error: String(err.message || err) });
});

// ---------- boot ----------
store.seed();

// Periodically expire stale pending orders (every 60s)
setInterval(() => store.expireStaleOrders(), 60_000);

// Start the Google Sheets poller (every 30s; the 5s UI sync reads memory)
sheets.startPolling(store, 30_000);

// v1.2: Start auto-payment verification poller (every 60s)
payments.startAutoVerify(store, sheets, notify);

// v2.0: bind the store to notify so admin-set SMTP/Telegram config takes effect
notify.bindStore(store);
auth.bindStore(store); // v2.2.1: for Sheet-based password reset

const notifyCfg = notify.isConfigured();
app.listen(PORT, () => {
  console.log(`\n  MIDAS MARKET v${store.APP_VERSION} running on http://localhost:${PORT}`);
  console.log(`  Customer store: http://localhost:${PORT}/`);
  console.log(`  Admin dashboard: http://localhost:${PORT}/admin.html`);
  console.log(`  Admin login: ${process.env.ADMIN_USERNAME || 'admin'} / ${process.env.ADMIN_PASSWORD ? '****' : 'midas2026'}`);
  console.log(`  Auto-payment verify: ${payments ? 'enabled' : 'disabled'} (60s poll)`);
  console.log(`  Email delivery: ${notifyCfg.email ? 'configured' : 'NOT configured (set SMTP_* in .env)'}`);
  console.log(`  Telegram bot:  ${notifyCfg.telegram ? 'configured' : 'NOT configured (set TELEGRAM_BOT_TOKEN in .env)'}`);
  console.log(`  Google Sheets: ${store.getSettings().googleSheetUrl ? 'connected' : 'not configured'}\n`);
});
