#!/usr/bin/env node
// Quick programmatic health check for MIDAS MARKET v2.0
// Run: npm run healthcheck

const PORT = process.env.PORT || 3030;
const BASE = `http://localhost:${PORT}`;

const paths = [
  '/', '/admin.html', '/manifest.json', '/sw.js', '/icon.svg',
  '/api/version', '/api/settings', '/api/products', '/api/sync?since=0',
  '/api/qr?data=test', '/api/apps-script'
];

(async () => {
  let pass = 0, fail = 0;
  for (const p of paths) {
    try {
      const res = await fetch(`${BASE}${p}`);
      const ok = res.status === 200;
      console.log(`${ok ? '✓' : '✗'} ${res.status}  ${p}`);
      if (ok) pass++; else fail++;
    } catch (e) {
      console.log(`✗ CONN  ${p}  (${e.message})`);
      fail++;
    }
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
})().catch(e => { console.error('healthcheck failed:', e); process.exit(1); });
