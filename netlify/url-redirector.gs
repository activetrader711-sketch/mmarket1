/**
 * MIDAS MARKET v2.2 - URL Redirector (Google Apps Script)
 * ============================================================================
 *
 * This tiny script turns a Google Sheet into a "URL redirector" for your
 * Netlify PWA shell. The Netlify shell fetches the Render URL from this
 * script at boot, so you can change the Render URL by just editing a cell
 * in the Google Sheet — no need to redeploy Netlify.
 *
 * SETUP:
 *   1. Create a new Google Sheet
 *   2. Put your Render URL in cell A1
 *      (e.g. https://midas-market-api.onrender.com)
 *   3. Extensions → Apps Script
 *   4. Delete the default code, paste this whole file
 *   5. Deploy → New deployment → Web app
 *      - Execute as: Me
 *      - Who has access: Anyone
 *   6. Copy the /exec URL
 *   7. Paste it into netlify/config.js:
 *      window.MM_SHEET_URL = 'https://script.google.com/macros/s/AKfycb.../exec';
 *
 * TO CHANGE THE RENDER URL LATER:
 *   Just edit cell A1 in the Google Sheet. Done.
 *   The Netlify shell will pick up the new URL within 5 minutes (cache expiry).
 */

function doGet(e) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet();
  var url = sheet.getRange('A1').getValue().toString().trim();

  // Remove trailing slashes for consistency
  url = url.replace(/\/+$/, '');

  // Return as plain text (the loader.js fetches this as text)
  return ContentService
    .createTextOutput(url)
    .setMimeType(ContentService.MimeType.TEXT);
}
