/**
 * MIDAS MARKET v1.2 - Google Apps Script backend
 * ------------------------------------------------------------
 * Paste this whole file into Extensions -> Apps Script of your Google Sheet.
 * Then Deploy -> New deployment -> Web app
 *   - Execute as: Me
 *   - Who has access: Anyone
 * Copy the /exec URL into MIDAS MARKET admin -> Google Sheet.
 *
 * The script auto-creates 5 tabs on first run: Products, Orders, Tickets, Settings, Categories.
 * It supports these actions (POST body or GET ?action=):
 *   getAll            -> returns { products, orders, tickets, settings, categories }
 *   upsertProduct     { product }      -> add or update by id
 *   deleteProduct     { id }
 *   upsertOrder       { order }        -> add or update by id
 *   upsertTicket      { ticket }       -> add or update by id
 *   setSettings       { settings }     -> merge into Settings tab
 *   setCategories     { categories: [] }  -> replace Categories tab
 *   replaceAll        { products, orders, tickets, settings, categories }  -> bulk overwrite
 */

var TAB_PRODUCTS   = 'Products';
var TAB_ORDERS     = 'Orders';
var TAB_TICKETS    = 'Tickets';
var TAB_SETTINGS   = 'Settings';
var TAB_CATEGORIES = 'Categories';

var PRODUCT_HEADERS = ['id','name','price','currency','category','image','description','stock','autoDeliver','createdAt','updatedAt','active'];
var ORDER_HEADERS   = ['id','productId','productName','unitPrice','quantity','total','currency','contact_telegram','contact_whatsapp','contact_email','paymentMethod','paymentAddress','paymentNetwork','paymentToken','txHash','note','status','createdAt','updatedAt','expiresAt'];
var TICKET_HEADERS  = ['id','subject','message','orderId','contact_telegram','contact_whatsapp','contact_email','status','reply','createdAt','updatedAt'];
var SETTINGS_KEYS   = ['googleSheetUrl','merchantUsdcAddress','merchantUsdcNetwork','merchantUsdcToken','merchantLtcAddress','merchantLtcNetwork','merchantLtcToken','merchantUsdtBep20Address','merchantUsdtBep20Network','merchantUsdtBep20Token','storeName','storeTagline','storeLogo','heroImage','heroTitle','heroBody','marqueeText','footerNoRefundText','adminTelegram','adminWhatsapp','adminEmail','autoFulfillOnVerify','polygonscanApiKey','bscscanApiKey','appVersion'];

function doGet(e) {
  try {
    var action = (e && e.parameter && e.parameter.action) || 'getAll';
    return json({ ok: true, action: action, data: dispatch(action, e.parameter, {}) });
  } catch (err) {
    return json({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  try {
    var body = {};
    if (e && e.postData && e.postData.contents) {
      try { body = JSON.parse(e.postData.contents); } catch (_) { body = {}; }
    }
    var action = body.action || 'getAll';
    return json({ ok: true, action: action, data: dispatch(action, {}, body) });
  } catch (err) {
    return json({ ok: false, error: String(err) });
  }
}

function json(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function dispatch(action, params, body) {
  ensureTabs();
  switch (action) {
    case 'getAll':        return getAll();
    case 'upsertProduct': return upsertRow(TAB_PRODUCTS, PRODUCT_HEADERS, body.product);
    case 'deleteProduct': return deleteRow(TAB_PRODUCTS, body.id);
    case 'upsertOrder':   return upsertRow(TAB_ORDERS, ORDER_HEADERS, flattenOrder(body.order));
    case 'upsertTicket':  return upsertRow(TAB_TICKETS, TICKET_HEADERS, flattenTicket(body.ticket));
    case 'setSettings':   return setSettings(body.settings || {});
    case 'setCategories': return setCategories(body.categories || []);
    case 'replaceAll':    return replaceAll(body);
    default:              return { error: 'unknown action: ' + action };
  }
}

// ---------- tabs ----------
function ensureTabs() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ensureTab(ss, TAB_PRODUCTS, PRODUCT_HEADERS);
  ensureTab(ss, TAB_ORDERS, ORDER_HEADERS);
  ensureTab(ss, TAB_TICKETS, TICKET_HEADERS);
  ensureTab(ss, TAB_SETTINGS, ['key','value']);
  ensureTab(ss, TAB_CATEGORIES, ['name']);
}

function ensureTab(ss, name, headers) {
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
  }
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    sh.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
}

// ---------- read all ----------
function getAll() {
  return {
    products: readAll(TAB_PRODUCTS, PRODUCT_HEADERS).map(unflattenProduct),
    orders:   readAll(TAB_ORDERS, ORDER_HEADERS).map(unflattenOrder),
    tickets:  readAll(TAB_TICKETS, TICKET_HEADERS).map(unflattenTicket),
    settings: readSettings(),
    categories: readCategories()
  };
}

// ---------- categories (v1.2) ----------
function readCategories() {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TAB_CATEGORIES);
  if (!sh || sh.getLastRow() < 2) return [];
  var vals = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
  var out = [];
  for (var i = 0; i < vals.length; i++) {
    if (vals[i][0]) out.push(String(vals[i][0]));
  }
  return out;
}
function setCategories(cats) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TAB_CATEGORIES);
  sh.clearContents();
  sh.getRange(1, 1, 1, 1).setValue('name').setFontWeight(true);
  sh.setFrozenRows(1);
  if (cats && cats.length) {
    var rows = cats.map(function(c){ return [String(c)]; });
    sh.getRange(2, 1, rows.length, 1).setValues(rows);
  }
  return { ok: true, categories: cats };
}

function readAll(name, headers) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return [];
  var values = sh.getRange(2, 1, sh.getLastRow() - 1, headers.length).getValues();
  var out = [];
  for (var i = 0; i < values.length; i++) {
    var row = values[i];
    var obj = {};
    for (var j = 0; j < headers.length; j++) obj[headers[j]] = row[j];
    out.push(obj);
  }
  return out;
}

// ---------- upsert / delete ----------
function upsertRow(name, headers, item) {
  if (!item || !item.id) return { error: 'id required' };
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  // find existing row by id (column A)
  var lastRow = sh.getLastRow();
  var existingRow = 0;
  if (lastRow >= 2) {
    var ids = sh.getRange(2, 1, lastRow - 1, 1).getValues();
    for (var i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === String(item.id)) { existingRow = i + 2; break; }
    }
  }
  var row = headers.map(function (h) { return serialize(item[h]); });
  if (existingRow > 0) {
    sh.getRange(existingRow, 1, 1, headers.length).setValues([row]);
  } else {
    sh.appendRow(row);
  }
  return { ok: true, id: item.id };
}

function deleteRow(name, id) {
  if (!id) return { error: 'id required' };
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  var lastRow = sh.getLastRow();
  if (lastRow < 2) return { ok: true, deleted: 0 };
  var ids = sh.getRange(2, 1, lastRow - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === String(id)) {
      sh.deleteRow(i + 2);
      return { ok: true, deleted: 1 };
    }
  }
  return { ok: true, deleted: 0 };
}

// ---------- settings ----------
function readSettings() {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TAB_SETTINGS);
  if (!sh || sh.getLastRow() < 2) return {};
  var values = sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues();
  var out = {};
  for (var i = 0; i < values.length; i++) {
    var k = values[i][0], v = values[i][1];
    if (k) out[k] = v;
  }
  // ensure all known keys exist
  for (var j = 0; j < SETTINGS_KEYS.length; j++) {
    if (!(SETTINGS_KEYS[j] in out)) out[SETTINGS_KEYS[j]] = '';
  }
  return out;
}

function setSettings(patch) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TAB_SETTINGS);
  var cur = readSettings();
  var merged = mergeObj(cur, patch);
  // rewrite tab
  sh.clearContents();
  sh.getRange(1, 1, 1, 2).setValues([['key','value']]).setFontWeight(true);
  sh.setFrozenRows(1);
  var rows = [];
  for (var k in merged) {
    if (merged.hasOwnProperty(k)) rows.push([k, serialize(merged[k])]);
  }
  if (rows.length) sh.getRange(2, 1, rows.length, 2).setValues(rows);
  return { ok: true, settings: merged };
}

function mergeObj(a, b) {
  var out = {};
  for (var k in a) if (a.hasOwnProperty(k)) out[k] = a[k];
  for (var k2 in b) if (b.hasOwnProperty(k2)) out[k2] = b[k2];
  return out;
}

// ---------- bulk replace ----------
function replaceAll(body) {
  if (Array.isArray(body.products)) rewriteTab(TAB_PRODUCTS, PRODUCT_HEADERS, body.products);
  if (Array.isArray(body.orders))   rewriteTab(TAB_ORDERS, ORDER_HEADERS, body.orders.map(flattenOrder));
  if (Array.isArray(body.tickets))  rewriteTab(TAB_TICKETS, TICKET_HEADERS, body.tickets.map(flattenTicket));
  if (Array.isArray(body.categories)) setCategories(body.categories);
  if (body.settings) setSettings(body.settings);
  return { ok: true };
}

function rewriteTab(name, headers, rows) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  sh.clearContents();
  sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight(true);
  sh.setFrozenRows(1);
  if (!rows.length) return;
  var data = rows.map(function (r) { return headers.map(function (h) { return serialize(r[h]); }); });
  sh.getRange(2, 1, data.length, headers.length).setValues(data);
}

// ---------- flatten helpers (nested contact object -> columns) ----------
function flattenOrder(o) {
  if (!o) return o;
  var c = o.contact || {};
  return {
    id: o.id, productId: o.productId, productName: o.productName,
    unitPrice: o.unitPrice, quantity: o.quantity, total: o.total,
    currency: o.currency,
    contact_telegram: c.telegram, contact_whatsapp: c.whatsapp, contact_email: c.email,
    paymentMethod: o.paymentMethod, paymentAddress: o.paymentAddress,
    paymentNetwork: o.paymentNetwork, paymentToken: o.paymentToken,
    txHash: o.txHash, note: o.note, status: o.status,
    createdAt: o.createdAt, updatedAt: o.updatedAt, expiresAt: o.expiresAt
  };
}
function flattenTicket(t) {
  if (!t) return t;
  var c = t.contact || {};
  return {
    id: t.id, subject: t.subject, message: t.message, orderId: t.orderId,
    contact_telegram: c.telegram, contact_whatsapp: c.whatsapp, contact_email: c.email,
    status: t.status, reply: t.reply, createdAt: t.createdAt, updatedAt: t.updatedAt
  };
}
function unflattenOrder(o) {
  if (!o) return o;
  return {
    id: o.id, productId: o.productId, productName: o.productName,
    unitPrice: num(o.unitPrice), quantity: num(o.quantity), total: num(o.total),
    currency: o.currency,
    contact: { telegram: str(o.contact_telegram), whatsapp: str(o.contact_whatsapp), email: str(o.contact_email) },
    paymentMethod: o.paymentMethod, paymentAddress: o.paymentAddress,
    paymentNetwork: o.paymentNetwork, paymentToken: o.paymentToken,
    txHash: o.txHash, note: o.note, status: o.status,
    createdAt: num(o.createdAt), updatedAt: num(o.updatedAt), expiresAt: num(o.expiresAt)
  };
}
function unflattenTicket(t) {
  if (!t) return t;
  return {
    id: t.id, subject: t.subject, message: t.message, orderId: t.orderId,
    contact: { telegram: str(t.contact_telegram), whatsapp: str(t.contact_whatsapp), email: str(t.contact_email) },
    status: t.status, reply: t.reply, createdAt: num(t.createdAt), updatedAt: num(t.updatedAt)
  };
}
function unflattenProduct(p) {
  if (!p) return p;
  return {
    id: p.id, name: str(p.name), price: num(p.price), currency: str(p.currency),
    category: str(p.category), image: str(p.image), description: str(p.description),
    stock: num(p.stock),
    autoDeliver: p.autoDeliver === true || p.autoDeliver === 'true' || p.autoDeliver === 'TRUE',
    createdAt: num(p.createdAt), updatedAt: num(p.updatedAt),
    active: p.active === true || p.active === 'true' || p.active === 'TRUE'
  };
}

// ---------- primitives ----------
function serialize(v) {
  if (v === undefined || v === null) return '';
  if (typeof v === 'object') return JSON.stringify(v);
  return v;
}
function str(v) { return v === undefined || v === null ? '' : String(v); }
function num(v) {
  if (v === undefined || v === null || v === '') return 0;
  var n = Number(v);
  return isNaN(n) ? 0 : n;
}
