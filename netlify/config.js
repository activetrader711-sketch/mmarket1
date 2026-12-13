// MIDAS MARKET v2.2 - Netlify PWA Shell Config
// ============================================================================
// This file is set ONCE when you deploy to Netlify. After that, you never
// need to redeploy Netlify to change the Render URL.
//
// HOW IT WORKS:
//   1. You create a Google Sheet and put your Render URL in cell A1
//      (e.g. https://midas-market-api.onrender.com)
//   2. You deploy a tiny Apps Script (provided in url-redirector.gs) that
//      reads cell A1 and returns the URL as plain text
//   3. You paste the Apps Script /exec URL below
//   4. Netlify fetches the Render URL from the Apps Script at boot,
//      then loads the full MIDAS MARKET app inside a borderless iframe
//
// TO CHANGE THE RENDER URL (e.g. new version, different Render service):
//   Just update cell A1 in your Google Sheet. That's it.
//   No need to redeploy Netlify or edit any files.
// ============================================================================

// Paste your Google Apps Script /exec URL here:
window.MM_SHEET_URL = 'https://script.google.com/macros/s/AKfycbx35Sc80W0hgX_X2VrKtRO1buAQ8o2F6Yfj7uCwSQwkTsMbJnh07VlDjp2W7iM9m7w7DQ/exec';

// Cache duration in milliseconds (how often to re-check the Sheet for a new URL)
// Default: 5 minutes (300000 ms). The cached URL is used for instant loads;
// a background refresh checks the Sheet every 5 minutes.
window.MM_CACHE_MS = 300000;

// Fallback Render URL (used only if the Apps Script is unreachable AND
// nothing is cached in localStorage). Leave empty to show an error message.
window.MM_FALLBACK_URL = '';
