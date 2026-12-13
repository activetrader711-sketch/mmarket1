# MIDAS MARKET - Roadmap & Debug Guide

This document collects recommendations for the **next update (v2)** and a debug guide you can follow when something doesn't behave the way you expect on v1 / v1.1.

---

## ✅ What shipped in v1.1

| # | Change | Where |
|---|--------|-------|
| 1 | Admin sidebar close button (✕) + hamburger (☰) reopen. Desktop collapses sidebar inline; mobile turns it into a slide-in drawer with backdrop. | `admin.html`, `admin.js`, `styles.css` |
| 2 | Mobile-responsive across iPhone SE (320px), iPhone 6 (375px), Samsung A55 (~390px), plus tablets. Modals go full-width on phones; toolbar stacks; product grid scales; iOS safe-area insets honored. | `styles.css` (3 new breakpoints) |
| 3 | Image upload section in the Add/Edit Product modal. Drag-drop or click-to-pick, 4 MB limit, whitelist of image extensions, live preview, falls back to URL paste. Files are saved to `public/uploads/`. | `server.js` (`/api/admin/upload`), `admin.js` (`bindImageUpload`) |
| 4 | Two new **active** crypto payment options: Litecoin (LTC) and USDT on BEP20 (BSC). Each is shown in the checkout modal only if its wallet address is set. The buyer picks which one to pay with; the chosen method is recorded on the order. | `lib/store.js`, `server.js`, `admin.js` Settings view, `store.js` checkout modal, `apps-script/Code.gs` |
| 5 | "Pay" column on admin orders tables so you can see at a glance which crypto/method each buyer chose. | `admin.js` (`viewOrders`) |
| 6 | iOS safe-area insets respected (notch + home indicator) via `env(safe-area-inset-*)`. | `styles.css` |

---

## 🗺️ Recommended for v2 (and beyond)

### Payments
- **Auto-verify USDC Polygon txs** — poll the Polygon RPC (e.g. `https://polygon-rpc.com`) for incoming USDC transfers to your merchant address and auto-mark orders `paid` when amount + timestamp match. Today the buyer pastes a tx hash and you mark paid manually.
- **Add Paystack + Flutterwave** as native fiat on-ramps for Nigerian customers who don't have crypto yet. Use Paystack's inline checkout (pop-up modal) — same UX pattern as the current checkout modal.
- **Add Moniepoint, Opay, PalmPay** via their respective transfer-account APIs.
- **Add Stripe** for international cards.
- **Add Alipay + Square** as regional options.
- **Generate QR codes locally** with the `qrcode` npm package instead of `api.qrserver.com` — removes the external dependency, works offline, and is privacy-friendly.
- **Multi-currency display** — show approximate NGN/USD/EUR equivalents next to the USDC price using a free price API (CoinGecko).
- **Order expiry timer in UI** — orders already expire after 1 hour server-side; show a countdown in the checkout modal.

### Store / UX
- **Cart** — today each checkout is one product. Add a cart so buyers can pay for multiple products in a single tx.
- **Product variants** — e.g. VPN 1-month / 6-month / 1-year at different prices.
- **Coupons / discount codes**.
- **Customer-side order tracking page** — buyer enters their order ID + contact, sees status. Today they can only ask you.
- **Product search by tag/keyword** — currently searches name + description; add a tags field and a tag filter.
- **Wishlists / favorites** (localStorage only).
- **Reviews / ratings** after order is fulfilled.
- **Pagination / infinite scroll** when the catalog grows past ~50 items.
- **Image gallery per product** (multiple images, not just one).
- **Digital delivery automation** — auto-email / auto-DM the license key or download link when order is marked paid. Use Nodemailer for email, Telegram Bot API for DMs.

### Admin / Operations
- **Multi-admin with roles** (owner / staff / support) instead of one shared password.
- **Audit log** — who changed what, when.
- **Export orders to CSV** directly from the admin (no need to open the Google Sheet).
- **Sales charts** — break down by day / week / month / product / payment method.
- **Low-stock email alerts** when a product drops below a threshold.
- **Bulk product import** via CSV upload.
- **Keyboard shortcuts** — `g o` go to overview, `g p` go to products, `/` focus search.
- **Mobile admin app shell** — the admin already works on phones in v1.1, but a bottom-tab layout (Overview / Orders / Products / Tickets / Settings) would be faster than a slide-in drawer for power users on the go.

### Backend / Infra
- **Persistent in-memory store** — today if the Node process restarts, in-memory data is lost (unless Google Sheets is connected). Add SQLite or LowDB as a local fallback so a restart doesn't wipe data when Sheets isn't configured.
- **WebSocket push instead of 5s poll** — today the admin polls every 5s; a Socket.io push would deliver new orders instantly with less traffic. The skill environment has a `mini-services` Socket.io example you can crib from.
- **Rate limiting** — `express-rate-limit` on `/api/orders` and `/api/tickets` to deter spam.
- **Image optimization** — run uploaded images through `sharp` to generate a 400px webp thumbnail + 1200px webp full, instead of serving the original.
- **S3 / R2 storage for uploads** — today uploads live in `public/uploads/` on the server disk; in production, push to S3 / Cloudflare R2 so the container stays stateless.
- **Helmet** for security headers, **compression** for gzip.
- **Healthcheck + graceful shutdown** — handle `SIGTERM` from Docker so the server finishes in-flight requests before exiting.
- **CI** — GitHub Actions that runs `node server.js` in a test mode and curls the endpoints on every push.
- **HTTPS redirect middleware** — force HTTPS when deployed behind ngrok / a reverse proxy.

### PWA / Mobile
- **Push notifications** for the admin when a new order arrives (Web Push API).
- **Add to home screen prompt** for repeat buyers.
- **Offline product browsing** — the service worker already caches assets; extend it to cache the product list so the store opens even offline (with a "you're offline" banner).
- **App store wrapper** — Capacitor or Tauri to package as a real iOS / Android app using the same codebase.

### Security (do these before going live with real money)
- **Replace placeholder wallet address** — the default `0xMIDAS_MERCHANT_WALLET_REPLACE_ME` will cause buyers to send USDC into the void.
- **Strong admin password + session secret** in `.env`.
- **Set `secure: true` on the session cookie** when behind HTTPS (today it's `lax` only so it works in the preview).
- **Captcha on checkout** to deter bot orders (hCaptcha or Cloudflare Turnstile, both free).
- **Webhook signature verification** when you add Paystack / Stripe / Flutterwave (each sends a signature header you must verify).
- **Backup the Google Sheet** automatically (Sheets → File → Version history is okay, but a daily Apps Script that exports to a second sheet is safer).

---

## 🐛 Debug guide

### Quick healthcheck
```bash
# Is the server up?
curl http://localhost:3030/api/settings

# Are all endpoints responding?
for path in / /admin.html /manifest.json /sw.js /api/settings /api/products "/api/sync?since=0"; do
  printf "%-25s " "$path"; curl -s -o /dev/null -w "%{http_code}\n" "http://localhost:3030$path"
done

# Login as admin and check stats
curl -c /tmp/cookies.txt -X POST -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"midas2026"}' http://localhost:3030/api/admin/login
curl -b /tmp/cookies.txt http://localhost:3030/api/admin/stats
```

### Server won't start
```bash
cd midas-market-v1.1
node server.js            # run in foreground to see the error
```
Common causes:
- `Error: Cannot find module 'multer'` → run `npm install`
- `EADDRINUSE :::3030` → another process is using port 3030. `lsof -i :3030` (Linux/Mac) or `netstat -ano | findstr :3030` (Windows), then kill it.
- `.env` file missing → `cp .env.example .env`

### Products not showing in the store
1. Open browser devtools → Network tab → check `/api/products` returns 200 with a non-empty array.
2. If empty, log in to admin → Products → make sure at least one product has the **Active** checkbox checked.
3. If 404, the server isn't running on port 3030.
4. If you see `MM.fmtPrice is not a function` in the console, your `js/common.js` and `js/store.js` are mismatched versions — re-extract the zip.

### Checkout modal opens but no payment methods
- Only methods with a non-empty wallet address show up. Admin → Settings → fill in `merchantUsdcAddress` (and optionally `merchantLtcAddress`, `merchantUsdtBep20Address`) → Save.

### Image upload fails
- Check browser devtools Network tab → `/api/admin/upload` should return `{ ok: true }`. If 401, your admin session expired — log in again.
- If 413, the file is over the 4 MB limit.
- If the upload succeeds but the image doesn't show on the product card, check that `public/uploads/` exists and the file is there. The product's `image` field should be `uploads/prod-XXXX.png`.

### Admin sidebar won't open on mobile
- Tap the ☰ hamburger button in the top-left of the admin topbar.
- If the backdrop appears but the sidebar doesn't slide in, check browser console for JS errors. The sidebar uses CSS transforms — old iOS Safari (<14) might need `-webkit-transform` prefixes.

### 5-second sync not updating the admin
- The sync only updates the timestamp when something **actually changed**. If you place an order via the store, you should see the admin's "Live · updated HH:MM:SS" pill refresh within 5s.
- If sync shows "syncing..." forever, the `/api/sync` endpoint is unreachable — check Network tab.
- If sync works but counts don't update, hard-refresh the admin page (`Ctrl+Shift+R`).

### Google Sheet integration
- Admin → Google Sheet → click "Pull from sheet now". If it fails:
  - The Apps Script URL must end with `/exec` (not `/dev`).
  - In Apps Script, Deploy → Manage deployments → make sure "Who has access" = **Anyone**.
  - Open the Apps Script URL directly in a browser — it should return JSON starting with `{"ok":true,"data":...`.
- If pull works but data looks wrong, check that you pasted the latest `apps-script/Code.gs` (v1.1 adds `paymentNetwork` + `paymentToken` columns to the Orders tab). Old sheets created with v1 Code.gs need the new columns added — easiest is to delete the Orders tab and let the script recreate it.

### Theme toggle not remembering
- Theme is stored in `localStorage.mm-theme`. If you're in a private/incognito window, it won't persist. Otherwise check that localStorage isn't being cleared by a browser extension.

### PWA install prompt doesn't appear
- Chrome only shows the install prompt after the user interacts with the app for ~30s and the manifest + SW are valid. Open devtools → Application → Manifest, check for errors.
- iOS Safari: Share → Add to Home Screen (manual, no prompt).

### Order status dropdown does nothing
- The dropdown uses a `change` event. If you click it but nothing happens, the order row may have been re-rendered by sync while you were clicking. Try again — the dropdown is rebound on every render.

### "At least one contact is required" error
- The buyer must fill in **at least one** of Telegram, WhatsApp, or Email. This is enforced both client-side (toast) and server-side (400 response).

### Logs
- Server log: `tail -f server.log` (or whatever file you redirected output to)
- Browser console: F12 → Console
- Network requests: F12 → Network → filter by "api"

---

## 📦 Packaging notes for v2

When you build v2, bump:
- `package.json` → `"version": "2.0.0"`
- `public/sw.js` → `CACHE = 'midas-market-v2'` (so users get the new assets immediately)
- `README.md` → update the version number
- `apps-script/Code.gs` → if you add columns, bump the header row and document the migration

The service worker cache name is the single biggest gotcha when shipping updates — if you forget to bump it, returning users will see stale JS/CSS from their browser cache even after you deploy.
