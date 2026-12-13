/* ===========================================================================
   MIDAS MARKET v2.0 - shared client utilities (lightweight)
   - v2.0: supports split deployment. Set window.MM_API_BASE to the Render API URL
       (e.g. 'https://midas-market.onrender.com') and ALL api calls + asset URLs
     will be prefixed with it. If unset, uses relative URLs (monolithic deploy).
   - URL helper preserves XTransformPort in the sandbox preview.
   - 5-second background sync engine that NEVER clears input fields.
   - Theme toggle (dark/light) with animated knob.
   - Toast + modal helpers.
   - Cart (localStorage), Web Notifications, sound (Web Audio API).
   ========================================================================== */

window.MM = (function () {

  // ---------- v2.0: API base URL ----------
  // Sources (first wins): window.MM_API_BASE (set by config.js), localStorage.mm_api_url,
  // ?api=... query param. Falls back to '' (relative URLs, monolithic deploy).
  function getApiBase() {
    if (window.MM_API_BASE) return String(window.MM_API_BASE).replace(/\/$/, '');
    try {
      const lp = localStorage.getItem('mm_api_url');
      if (lp) return lp.replace(/\/$/, '');
    } catch (e) {}
    try {
      const qp = new URL(window.location.href).searchParams.get('api');
      if (qp) return qp.replace(/\/$/, '');
    } catch (e) {}
    return '';
  }

  // ---------- URL helper (preserves XTransformPort in sandbox preview; prepends API_BASE for split deploy) ----------
  function withPort(path) {
    const apiBase = getApiBase();
    try {
      const here = new URL(window.location.href);
      const port = here.searchParams.get('XTransformPort');
      // If path is already absolute (starts with http), leave it alone
      if (/^https?:\/\//i.test(path)) return path;
      // Build the final URL
      let u;
      if (apiBase) {
        u = new URL(path, apiBase);
      } else {
        u = new URL(path, here);
      }
      if (port) u.searchParams.set('XTransformPort', port);
      // For split deployment, return the full absolute URL
      if (apiBase) return u.toString();
      // For monolithic, return relative path
      return u.pathname + u.search + u.hash;
    } catch (e) {
      return path;
    }
  }

  // Resolve a static asset URL (images, icons) using the same logic.
  // For monolithic deploy: relative. For split deploy: same-origin (Netlify serves static).
  function assetUrl(path) {
    if (/^https?:\/\//i.test(path) || path.startsWith('data:')) return path;
    // Static assets are always served by the same host as the HTML (Netlify for split deploy)
    return path;
  }

  async function apiGet(path) {
    const res = await fetch(withPort(path), { credentials: 'include' });
    return res.json();
  }
  async function apiPost(path, body) {
    const res = await fetch(withPort(path), {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    });
    return res.json();
  }
  async function apiPut(path, body) {
    const res = await fetch(withPort(path), {
      method: 'PUT',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    });
    return res.json();
  }
  async function apiDelete(path) {
    const res = await fetch(withPort(path), { method: 'DELETE', credentials: 'include' });
    return res.json();
  }

  // ---------- theme ----------
  function getStoredTheme() {
    return localStorage.getItem('mm-theme') || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  }
  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('mm-theme', theme);
    // update theme-color meta
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0B1220' : '#0EA5E9');
  }
  function initTheme() {
    applyTheme(getStoredTheme());
    document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cur = document.documentElement.getAttribute('data-theme') || 'light';
        applyTheme(cur === 'dark' ? 'light' : 'dark');
      });
    });
  }

  // ---------- toast ----------
  function toast(msg, kind) {
    let wrap = document.querySelector('.toast-wrap');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.className = 'toast-wrap';
      document.body.appendChild(wrap);
    }
    const t = document.createElement('div');
    t.className = 'toast ' + (kind || '');
    t.textContent = msg;
    wrap.appendChild(t);
    setTimeout(() => {
      t.style.transition = 'opacity 300ms, transform 300ms';
      t.style.opacity = '0';
      t.style.transform = 'translateX(20px)';
      setTimeout(() => t.remove(), 320);
    }, 3000);
  }

  // ---------- modal helper ----------
  function openModal(html) {
    closeModal();
    const back = document.createElement('div');
    back.className = 'modal-backdrop';
    back.innerHTML = `<div class="modal">${html}</div>`;
    back.addEventListener('click', (e) => {
      if (e.target === back) closeModal();
    });
    document.body.appendChild(back);
    document.body.style.overflow = 'hidden';
    return back;
  }
  function closeModal() {
    document.querySelectorAll('.modal-backdrop').forEach((b) => b.remove());
    document.body.style.overflow = '';
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModal();
  });

  // ---------- format helpers ----------
  function fmtPrice(n, currency) {
    const v = Number(n || 0).toFixed(2);
    return v + ' ' + (currency || 'USDC');
  }
  function fmtTime(ts) {
    if (!ts) return '-';
    const d = new Date(ts);
    return d.toLocaleString(undefined, {
      month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit'
    });
  }
  function timeAgo(ts) {
    if (!ts) return '-';
    const s = Math.floor((Date.now() - ts) / 1000);
    if (s < 60) return s + 's ago';
    const m = Math.floor(s / 60); if (m < 60) return m + 'm ago';
    const h = Math.floor(m / 60); if (h < 24) return h + 'h ago';
    const d = Math.floor(h / 24); return d + 'd ago';
  }
  function escapeHtml(s) {
    return String(s || '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[c]);
  }

  // ---------- 5-second background sync engine ----------
  // Designed to NEVER clear input fields. Re-renders only the data-bound
  // regions of the page through callbacks the page registers.
  //
  // Usage:
  //   MM.startSync({ intervalMs: 5000, onDelta: (snap) => {...} });
  // The engine remembers the last version it saw and asks the server for
  // deltas. If `changed: false`, onDelta is NOT called.

  let syncState = { running: false, version: 0, timer: null, inFlight: false, cb: null, intervalMs: 5000 };

  async function tick() {
    if (syncState.inFlight) return;
    syncState.inFlight = true;
    try {
      const data = await apiGet('/api/sync?since=' + syncState.version);
      if (data && data.ok) {
        syncState.version = data.version;
        if (data.changed && syncState.cb) {
          try { syncState.cb(data); } catch (e) { console.warn('[sync] cb error', e); }
        }
      }
    } catch (e) {
      // silent: network blips shouldn't disturb the user
    } finally {
      syncState.inFlight = false;
    }
  }

  function startSync(opts) {
    if (syncState.running) stopSync();
    syncState.cb = opts.onDelta || null;
    syncState.intervalMs = opts.intervalMs || 5000;
    syncState.version = opts.sinceVersion || 0;
    syncState.running = true;
    // fire one immediately, then on interval
    tick();
    syncState.timer = setInterval(tick, syncState.intervalMs);
  }
  function stopSync() {
    if (syncState.timer) clearInterval(syncState.timer);
    syncState.timer = null;
    syncState.running = false;
  }
  function forceSyncNow() { return tick(); }

  // ---------- PWA registration ----------
  function registerSW() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register(withPort('/sw.js')).catch(() => {});
    }
  }

  // ---------- init on DOM ready ----------
  document.addEventListener('DOMContentLoaded', () => {
    initTheme();
    registerSW();
    // v2.2.1: Restore cart badge from localStorage on page load (survives refresh)
    cartUpdateBadge();
  });

  // ---------- Cart (v1.2 - localStorage) ----------
  // Cart structure: [ { productId, name, price, currency, image, quantity, maxStock } ]
  const CART_KEY = 'mm-cart-v1';

  function cartLoad() {
    try { return JSON.parse(localStorage.getItem(CART_KEY) || '[]'); }
    catch { return []; }
  }
  function cartSave(items) {
    localStorage.setItem(CART_KEY, JSON.stringify(items));
    cartUpdateBadge(items);
  }
  // v2.2.1: Update the cart badge WITHOUT saving (for page load from existing localStorage)
  function cartUpdateBadge(items) {
    items = items || cartLoad();
    document.querySelectorAll('.cart-count-badge').forEach(el => {
      const total = items.reduce((s, i) => s + i.quantity, 0);
      el.textContent = String(total);
      el.classList.toggle('hidden', total === 0);
    });
  }
  function cartAdd(product, qty) {
    qty = Math.max(1, Number(qty) || 1);
    const items = cartLoad();
    const existing = items.find(i => i.productId === product.id);
    if (existing) {
      const max = existing.maxStock || 999;
      existing.quantity = Math.min(max, existing.quantity + qty);
    } else {
      items.push({
        productId: product.id,
        name: product.name,
        price: product.price,
        currency: product.currency || 'USDC',
        image: product.image || 'assets/product-placeholder.svg',
        quantity: Math.min(product.stock || 999, qty),
        maxStock: product.stock || 999
      });
    }
    cartSave(items);
    return items;
  }
  function cartRemove(productId) {
    const items = cartLoad().filter(i => i.productId !== productId);
    cartSave(items);
    return items;
  }
  function cartSetQty(productId, qty) {
    const items = cartLoad();
    const it = items.find(i => i.productId === productId);
    if (it) {
      it.quantity = Math.max(1, Math.min(it.maxStock || 999, Number(qty) || 1));
      cartSave(items);
    }
    return items;
  }
  function cartClear() {
    cartSave([]);
  }
  function cartCount() {
    return cartLoad().reduce((s, i) => s + i.quantity, 0);
  }
  function cartTotal() {
    return cartLoad().reduce((s, i) => s + (i.price * i.quantity), 0);
  }

  // ---------- Notification sound (v1.2 - Web Audio API) ----------
  // Generates a pleasant "ding-ding" tone without needing an audio file.
  let audioCtx = null;
  function getAudioCtx() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    return audioCtx;
  }
  function playSound(kind) {
    if (MM.muted) return;
    const ctx = getAudioCtx();
    if (!ctx) return;
    // Some browsers require a user gesture before audio plays
    if (ctx.state === 'suspended') {
      try { ctx.resume(); } catch (e) {}
    }
    const now = ctx.currentTime;
    const tones = kind === 'new-order'
      ? [{ f: 880, t: 0, d: 0.15 }, { f: 1320, t: 0.18, d: 0.25 }]   // A5 then E6
      : [{ f: 660, t: 0, d: 0.15 }];
    tones.forEach(({ f, t, d }) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = f;
      gain.gain.setValueAtTime(0, now + t);
      gain.gain.linearRampToValueAtTime(0.25, now + t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + t + d);
      osc.connect(gain); gain.connect(ctx.destination);
      osc.start(now + t);
      osc.stop(now + t + d + 0.05);
    });
  }

  // ---------- Mute/unmute ----------
  let muted = (localStorage.getItem('mm-muted') === '1');
  function isMuted() { return muted; }
  function setMuted(m) {
    muted = !!m;
    localStorage.setItem('mm-muted', muted ? '1' : '0');
    document.querySelectorAll('#muteIcon').forEach(el => el.textContent = muted ? '🔇' : '🔊');
    document.querySelectorAll('#muteToggleBtn').forEach(el => el.classList.toggle('muted', muted));
  }

  // ---------- Web Notifications API ----------
  async function ensureNotificationPermission() {
    if (!('Notification' in window)) return false;
    if (Notification.permission === 'granted') return true;
    if (Notification.permission === 'denied') return false;
    try {
      const p = await Notification.requestPermission();
      return p === 'granted';
    } catch { return false; }
  }
  function showBrowserNotification(title, body) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    try {
      const n = new Notification(title, {
        body: body,
        icon: 'icon-192.png',
        badge: 'icon-192.png',
        tag: 'midas-order'
      });
      setTimeout(() => n.close(), 8000);
    } catch (e) { /* ignore */ }
  }

  // ---------- version display (v1.2) ----------
  function setVersionDisplay(v) {
    const ver = 'v' + v;
    document.querySelectorAll('#storeVersion, #adminVersionBadge').forEach(el => el.textContent = ver);
    document.querySelectorAll('#footerVersion').forEach(el => {
      el.innerHTML = 'MIDAS MARKET ' + ver + ' &middot; Powered by USDC on Polygon, LTC, USDT BEP20 &middot; <a href="admin.html">Admin</a>';
    });
  }

  return {
    withPort,
    apiGet, apiPost, apiPut, apiDelete,
    toast, openModal, closeModal,
    fmtPrice, fmtTime, timeAgo, escapeHtml,
    startSync, stopSync, forceSyncNow,
    applyTheme, getStoredTheme,
    // v1.2
    cartLoad, cartAdd, cartRemove, cartSetQty, cartClear, cartCount, cartTotal, cartUpdateBadge,
    playSound, isMuted, setMuted,
    ensureNotificationPermission, showBrowserNotification,
    setVersionDisplay,
    getApiBase,
    assetUrl,
    get muted() { return muted; }
  };
})();
