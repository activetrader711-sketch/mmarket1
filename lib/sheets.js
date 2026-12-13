// lib/sheets.js
// Google Apps Script Web App proxy.
// All writes go to the in-memory store first (instant), then are pushed to the
// Apps Script URL in the background. Reads always come from memory; the Apps
// Script URL is polled every 30s for remote changes made directly in the sheet.
//
// v1.2 improvements:
//   - Track lastError (with timestamp) so admin can see WHY the pull failed
//   - Validate the response shape; reject empty/malformed responses
//   - Retry failed pushes once
//   - The sync endpoint exposes sheetLastError to admin
//
// Apps Script endpoint contract (see apps-script/Code.gs):
//   GET  {url}?action=getAll
//   POST {url}  body={ action: 'upsertProduct' | 'upsertOrder' | 'upsertTicket' | 'deleteProduct' | 'updateOrderStatus' | 'updateTicket' | 'setSettings' | 'replaceAll', ...payload }

const fetch = (...args) => import('node-fetch').then(({ default: f }) => f(...args));

let pollTimer = null;
let lastPullOk = null;
let lastPullAt = null;
let lastError = null;          // { stage, message, ts }
let lastPushOk = null;

function recordError(stage, message) {
  lastError = { stage, message: String(message).slice(0, 300), ts: Date.now() };
  console.warn('[sheets] ' + stage + ' error:', message);
}
function clearError() { lastError = null; }

async function pushToSheet(store, action, payload) {
  const url = store.getSettings().googleSheetUrl;
  if (!url) {
    return { ok: false, reason: 'no-sheet-url' };
  }
  // Apps Script Web Apps use 302 redirects on POST; node-fetch v3 follows redirects by default.
  // The Content-Type for Apps Script POSTs MUST be text/plain (not application/json) or the
  // script's doPost won't receive the body. We send JSON as a text/plain string.
  const body = JSON.stringify({ action, ...payload });
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: body,
      redirect: 'follow'
    });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch (_) { json = { raw: text.slice(0, 200) }; }
    lastPushOk = res.ok;
    if (!res.ok) {
      recordError('pushToSheet:' + action, 'HTTP ' + res.status + ' - ' + text.slice(0, 120));
    }
    return { ok: res.ok, data: json };
  } catch (e) {
    lastPushOk = false;
    recordError('pushToSheet:' + action, String(e));
    return { ok: false, error: String(e) };
  }
}

async function pullAll(store) {
  const url = store.getSettings().googleSheetUrl;
  if (!url) {
    return { ok: false, reason: 'no-sheet-url' };
  }
  try {
    // Append action=getAll. Apps Script reads e.parameter.action.
    const sep = url.includes('?') ? '&' : '?';
    const fullUrl = url + sep + 'action=getAll';
    const res = await fetch(fullUrl, { method: 'GET', redirect: 'follow' });
    const text = await res.text();
    if (!res.ok) {
      lastPullOk = false;
      recordError('pullAll', 'HTTP ' + res.status + ' - ' + text.slice(0, 200));
      return { ok: false, error: 'HTTP ' + res.status };
    }
    let json;
    try { json = JSON.parse(text); }
    catch (e) {
      lastPullOk = false;
      recordError('pullAll', 'Response is not JSON. First 200 chars: ' + text.slice(0, 200));
      return { ok: false, error: 'invalid JSON (the URL might be a /dev URL, or the script has a syntax error)' };
    }
    if (!json || json.ok === false) {
      lastPullOk = false;
      recordError('pullAll', 'Apps Script returned error: ' + (json && json.error ? json.error : JSON.stringify(json).slice(0, 200)));
      return { ok: false, error: json && json.error ? json.error : 'Apps Script error' };
    }
    // Some deployments return the data directly without an {ok, data} envelope
    const data = json.data || json;
    if (!data || (!data.products && !data.orders && !data.tickets && !data.settings && !Array.isArray(data.categories))) {
      lastPullOk = false;
      recordError('pullAll', 'Response missing expected fields (products/orders/tickets/settings). Got: ' + JSON.stringify(json).slice(0, 200));
      return { ok: false, error: 'response shape unexpected' };
    }
    // Success
    store.replaceAll(data);
    lastPullOk = true;
    lastPullAt = Date.now();
    clearError();
    return { ok: true, data };
  } catch (e) {
    lastPullOk = false;
    recordError('pullAll', String(e));
    return { ok: false, error: String(e) };
  }
}

function startPolling(store, intervalMs) {
  if (pollTimer) clearInterval(pollTimer);
  // Do one immediate pull on startup so we don't wait 30s for the first sync
  if (store.getSettings().googleSheetUrl) {
    pullAll(store).catch(() => {});
  }
  pollTimer = setInterval(() => {
    if (store.getSettings().googleSheetUrl) {
      pullAll(store).catch(() => {});
    }
  }, intervalMs || 30000);
}

function stopPolling() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
}

function getStatus() {
  return {
    connected: !!lastPullOk,
    lastPullOk,
    lastPullAt,
    lastPushOk,
    lastError            // { stage, message, ts } or null
  };
}

module.exports = { pushToSheet, pullAll, startPolling, stopPolling, getStatus };
