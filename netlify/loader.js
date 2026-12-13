// MIDAS MARKET v2.2 - Shell Loader
// ============================================================================
// Fetches the current Render URL from a Google Apps Script endpoint,
// caches it in localStorage for fast subsequent loads, then injects it
// into a full-screen borderless iframe.
//
// The browser URL stays as market.netlify.app — the iframe content comes
// from the Render server but the address bar never changes.
// ============================================================================

(function () {
  var SHEET_URL = window.MM_SHEET_URL || '';
  var CACHE_MS = window.MM_CACHE_MS || 300000;
  var FALLBACK = window.MM_FALLBACK_URL || '';
  var CACHE_KEY = 'mm_render_url_v22';
  var CACHE_AT_KEY = 'mm_render_url_at_v22';

  // Determine what page to load inside the iframe
  // index.html → loads RENDER_URL/  (the store)
  // admin.html → loads RENDER_URL/admin.html  (the admin dashboard)
  var isAdmin = window.location.pathname.indexOf('admin') !== -1;
  var iframeSuffix = isAdmin ? '/admin.html' : '/';

  function getCachedUrl() {
    try {
      return localStorage.getItem(CACHE_KEY) || '';
    } catch (e) { return ''; }
  }
  function getCachedAt() {
    try {
      return parseInt(localStorage.getItem(CACHE_AT_KEY) || '0', 10);
    } catch (e) { return 0; }
  }
  function setCache(url) {
    try {
      localStorage.setItem(CACHE_KEY, url);
      localStorage.setItem(CACHE_AT_KEY, String(Date.now()));
    } catch (e) {}
  }

  // Fetch the Render URL from the Google Apps Script
  async function fetchRenderUrl() {
    if (!SHEET_URL) return '';
    try {
      // Apps Script returns plain text (the Render URL from cell A1)
      var sep = SHEET_URL.indexOf('?') !== -1 ? '&' : '?';
      var res = await fetch(SHEET_URL + sep + 't=' + Date.now(), {
        method: 'GET',
        redirect: 'follow'
      });
      if (!res.ok) return '';
      var text = (await res.text()).trim();
      // Validate it looks like a URL
      if (text && /^https?:\/\//i.test(text)) {
        text = text.replace(/\/+$/, ''); // strip trailing slashes
        setCache(text);
        return text;
      }
      // Maybe it's JSON { "url": "..." }
      try {
        var json = JSON.parse(text);
        if (json && json.url) {
          var u = String(json.url).replace(/\/+$/, '');
          setCache(u);
          return u;
        }
      } catch (e2) {}
      return '';
    } catch (e) {
      return '';
    }
  }

  // Main boot sequence
  async function boot() {
    var loader = document.getElementById('bootLoader');
    var appFrame = document.getElementById('appFrame');
    var fallback = document.getElementById('fallback');
    var statusText = document.getElementById('bootStatus');

    if (!appFrame) return;

    // Step 1: Try cached URL first (instant load)
    var cached = getCachedUrl();
    var cachedAt = getCachedAt();
    var cacheFresh = cached && (Date.now() - cachedAt < CACHE_MS);

    var renderUrl = '';

    if (cacheFresh) {
      // Cache is fresh — use it immediately, refresh in background
      renderUrl = cached;
      if (statusText) statusText.textContent = 'Loading store…';
      loadIframe(renderUrl);
      // Background refresh (don't await)
      fetchRenderUrl().then(function (freshUrl) {
        if (freshUrl && freshUrl !== cached) {
          // URL changed — reload the iframe with the new URL
          loadIframe(freshUrl);
        }
      });
      return;
    }

    // Step 2: Cache is stale or empty — fetch from Apps Script
    if (statusText) statusText.textContent = 'Connecting to server…';

    if (SHEET_URL) {
      renderUrl = await fetchRenderUrl();
    }

    // Step 3: If Apps Script failed, try stale cache
    if (!renderUrl && cached) {
      renderUrl = cached;
      if (statusText) statusText.textContent = 'Using cached server…';
    }

    // Step 4: If still no URL, try fallback
    if (!renderUrl && FALLBACK) {
      renderUrl = FALLBACK;
    }

    // Step 5: Load the iframe or show fallback
    if (renderUrl) {
      loadIframe(renderUrl);
    } else {
      // Show fallback error
      if (loader) loader.style.display = 'none';
      if (fallback) fallback.style.display = 'flex';
    }
  }

  function loadIframe(renderUrl) {
    var loader = document.getElementById('bootLoader');
    var appFrame = document.getElementById('appFrame');
    var fallback = document.getElementById('fallback');
    if (!appFrame) return;

    var fullUrl = renderUrl + iframeSuffix;

    // Set up the onload handler — hide loader when iframe finishes loading
    appFrame.onload = function () {
      if (loader) {
        loader.classList.add('hide');
        // Remove from DOM after fade
        setTimeout(function () { if (loader) loader.style.display = 'none'; }, 700);
      }
      appFrame.style.opacity = '1';
    };

    // Set the iframe src
    appFrame.src = fullUrl;

    // Safety timeout — if iframe doesn't load in 15 seconds, show fallback
    setTimeout(function () {
      if (loader && loader.style.display !== 'none' && !loader.classList.contains('hide')) {
        // Still loading after 15s — check if the iframe actually loaded
        try {
          // If we can access the iframe's contentWindow, it loaded
          if (appFrame.contentWindow && appFrame.contentWindow.document) {
            // It loaded but onload didn't fire (cross-origin) — force hide loader
            loader.classList.add('hide');
            setTimeout(function () { if (loader) loader.style.display = 'none'; }, 700);
            appFrame.style.opacity = '1';
          }
        } catch (e) {
          // Cross-origin — can't check. Assume it loaded and hide loader.
          loader.classList.add('hide');
          setTimeout(function () { if (loader) loader.style.display = 'none'; }, 700);
          appFrame.style.opacity = '1';
        }
      }
    }, 15000);
  }

  // Start when DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
