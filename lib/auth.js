// lib/auth.js
// Simple session-based admin auth for MIDAS MARKET v2.2.1.
// Sessions are signed cookies; one shared username/password from env or Google Sheet.
//
// v2.2.1: Password can be reset from the Google Sheet Settings tab.
// The store reads `adminPassword` from the Sheet on every pull (every 30s).
// If settings.adminPassword is non-empty, it takes precedence over the env var.

const crypto = require('crypto');

const SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours
const sessions = new Map(); // token -> { expiresAt }

// Reference to the store module (set via bindStore at boot)
let boundStore = null;
function bindStore(s) { boundStore = s; }

function createSession() {
  const token = crypto.randomBytes(32).toString('hex');
  sessions.set(token, { expiresAt: Date.now() + SESSION_TTL_MS });
  return token;
}

function validateSession(token) {
  if (!token) return false;
  const s = sessions.get(token);
  if (!s) return false;
  if (s.expiresAt < Date.now()) {
    sessions.delete(token);
    return false;
  }
  return true;
}

function destroySession(token) {
  if (token) sessions.delete(token);
}

function checkCredentials(username, password) {
  const u = process.env.ADMIN_USERNAME || 'admin';
  // v2.2.1: Check for Sheet-set password first, then env var
  let p = process.env.ADMIN_PASSWORD || 'midas2026';
  if (boundStore) {
    const s = boundStore.getSettings();
    if (s.adminPassword && String(s.adminPassword).trim()) {
      p = String(s.adminPassword).trim();
    }
  }
  // constant-time-ish compare (only if lengths match)
  const pwBuf = Buffer.from(String(password));
  const expectedBuf = Buffer.from(p);
  if (pwBuf.length !== expectedBuf.length) return false;
  return (
    username === u &&
    crypto.timingSafeEqual(pwBuf, expectedBuf)
  );
}

module.exports = {
  createSession, validateSession, destroySession, checkCredentials, bindStore, SESSION_TTL_MS
};
