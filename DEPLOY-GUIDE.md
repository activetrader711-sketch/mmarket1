# MIDAS MARKET v2.1 — Complete Render + Netlify Deployment Guide

This guide walks you through deploying MIDAS MARKET v2.1 for free using:
- **GitHub** (free public repo to hold your code)
- **Render** (free Node.js host for the API server)
- **Netlify** (free CDN host for the PWA shell)

Total time: ~20 minutes. Total cost: $0.

---

## Architecture Overview

```
┌─────────────────┐        ┌──────────────────┐
│   Netlify        │        │   Render          │
│   (PWA shell)    │───────▶│   (Node API)      │
│                  │  HTTPS │                   │
│  index.html      │  fetch │  server.js        │
│  admin.html      │        │  /api/*           │
│  css/js/icons    │        │  lib/*            │
│                  │        │                   │
│  Global CDN      │        │  Auto-deploy      │
│  Free SSL        │        │  Free SSL         │
└─────────────────┘        └──────────────────┘
        ▲                            ▲
        │                            │
        └──── GitHub repo ───────────┘
              (both read from here)
```

- **Netlify** serves the static frontend (HTML/CSS/JS/images) on a global CDN with free SSL.
- **Render** runs the Node.js Express server (all API endpoints, Google Sheets sync, auto-payment verification).
- The Netlify frontend calls the Render API using `window.MM_API_BASE` set in `netlify/config.js`.
- Both services auto-deploy when you push to your GitHub repo.

---

## Step 1: Create a GitHub Repository

1. Go to **https://github.com/new**
2. Repository name: `midas-market` (or any name you like)
3. Visibility: **Public** (required for free Render + Netlify)
4. Check **"Add a README file"**
5. Click **Create repository**
6. Note your repo URL: `https://github.com/YOUR_USERNAME/midas-market`

---

## Step 2: Upload the Code to GitHub

### Option A: Upload via GitHub web UI (easiest)

1. Unzip `midas-market-v2.1-deploy.zip` on your computer
2. Go to your GitHub repo → click **"uploading an existing file"**
3. Drag ALL files from the unzipped folder into the GitHub upload area
4. Commit message: `Initial MIDAS MARKET v2.1 deployment`
5. Click **Commit changes**

### Option B: Upload via Git command line

```bash
# Unzip the deployment file
unzip midas-market-v2.1-deploy.zip
cd midas-market-v2.1-deploy

# Initialize git
git init
git add -A
git commit -m "Initial MIDAS MARKET v2.1 deployment"
git branch -M main

# Connect to your GitHub repo (replace YOUR_USERNAME)
git remote add origin https://github.com/YOUR_USERNAME/midas-market.git
git push -u origin main
```

### What should be in the repo

After upload, your repo should contain:
```
midas-market/
├── server.js              ← Render runs this
├── package.json           ← Render reads this for deps
├── render.yaml            ← Render blueprint
├── lib/                   ← store.js, sheets.js, auth.js, payments.js, notify.js
├── apps-script/           ← Code.gs (served via /api/apps-script)
├── public/                ← Static files (used if monolithic deploy)
├── netlify/               ← Netlify publishes this folder
│   ├── index.html         ← PWA shell with loading screen
│   ├── admin.html         ← Admin dashboard
│   ├── config.js          ← YOU EDIT THIS (step 5)
│   ├── css/               ← Styles
│   ├── js/                ← common.js, store.js, admin.js
│   ├── assets/            ← Product placeholder images
│   ├── icon.svg           ← Logo
│   ├── icon-192.png       ← PWA icon
│   ├── icon-512.png       ← PWA icon
│   ├── manifest.json      ← PWA manifest
│   ├── sw.js              ← Service worker
│   ├── _redirects         ← SPA redirect rule
│   └── netlify.toml       ← Netlify config
├── scripts/               ← healthcheck.js
├── launcher.js            ← Cross-platform launcher
├── .env.example           ← Reference for env vars
├── .gitignore             ← Excludes node_modules, .env, logs
├── Dockerfile             ← For Docker deploy (optional)
├── docker-compose.yml     ← For Docker + ngrok (optional)
├── README.md              ← Documentation
└── START-HERE.txt         ← Quick start
```

---

## Step 3: Deploy the API on Render

### 3.1 Create a Render account
1. Go to **https://render.com** → Sign up (use GitHub to sign in)
2. Verify your email

### 3.2 Create the web service
1. Dashboard → **New +** → **Web Service**
2. Connect your GitHub account if prompted
3. Select your `midas-market` repo
4. Fill in:
   - **Name**: `midas-market-api` (or any name)
   - **Region**: Oregon (or closest to your buyers)
   - **Runtime**: Node
   - **Branch**: main
   - **Build Command**: `npm install`
   - **Start Command**: `node server.js`
   - **Instance Type**: Free

   > If you uploaded `render.yaml`, Render may auto-detect these settings. You can also use Dashboard → New → Blueprint and select the repo.

5. Click **Advanced** → **Add Environment Variable** and add each of these:

| Key | Value | Notes |
|-----|-------|-------|
| `ADMIN_USERNAME` | `admin` | Your admin login username |
| `ADMIN_PASSWORD` | `your_secure_password` | **CHANGE THIS** — don't use the default |
| `SESSION_SECRET` | `a_long_random_string_here` | **CHANGE THIS** — use 32+ random characters |
| `MERCHANT_USDC_ADDRESS` | `0xYourPolygonWallet` | Your Polygon wallet for USDC payments |
| `MERCHANT_LTC_ADDRESS` | `ltc1qYourLtcWallet` | Your Litecoin wallet (optional) |
| `MERCHANT_USDT_BEP20_ADDRESS` | `0xYourBscWallet` | Your BSC wallet for USDT (optional) |
| `ADMIN_TELEGRAM` | `@your_username` | Shown in storefront contact popup |
| `ADMIN_EMAIL` | `you@example.com` | Shown in storefront contact popup |
| `APP_VERSION` | `2.1.0` | Auto-displayed in UI |
| `CORS_ORIGIN` | `*` | Allows the Netlify site to call the API |

   > Optional (for auto-payment verification):
   > - `POLYGONSCAN_API_KEY` — free key from https://polygonscan.com/myapikey
   > - `BSCSCAN_API_KEY` — free key from https://bscscan.com/myapikey
   > - `AUTO_FULFILL_ON_VERIFY` — `true`

   > Optional (for email delivery — can also set in admin Notifications tab):
   > - `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`

   > Optional (for Telegram bot — can also set in admin Notifications tab):
   > - `TELEGRAM_BOT_TOKEN` — from @BotFather

6. Click **Create Web Service**

### 3.3 Wait for deployment
- Render will run `npm install` then `node server.js`
- Watch the logs — you should see:
  ```
  MIDAS MARKET v2.1.0 running on http://0.0.0.0:$PORT
  Customer store: http://0.0.0.0:$PORT/
  Admin dashboard: http://0.0.0.0:$PORT/admin.html
  Admin login: admin / ****
  ```
- This takes 2-5 minutes on the free tier

### 3.4 Note your Render URL
- Render assigns a URL like: `https://midas-market-api.onrender.com`
- **Write this down** — you'll need it in Step 5
- Test it: open `https://midas-market-api.onrender.com/api/version` in your browser
  - Should return: `{"ok":true,"version":"2.1.0"}`

### 3.5 (Optional) Configure persistent disk for uploads
On the free tier, uploaded product images are lost when Render restarts the service (which happens on every deploy and every 15 minutes of inactivity). To fix this:

1. Render dashboard → your service → **Disks**
2. Add disk:
   - **Name**: `uploads`
   - **Mount Path**: `/opt/render/project/src/public/uploads`
   - **Size**: 1 GB (free tier max)
3. Save

> Alternatively, use the admin dashboard to upload product images to a URL (e.g. Imgur, Cloudinary) instead of the local uploads folder.

---

## Step 4: Deploy the PWA Shell on Netlify

### 4.1 Create a Netlify account
1. Go to **https://app.netlify.com** → Sign up (use GitHub to sign in)

### 4.2 Create the site from GitHub
1. Dashboard → **Add new site** → **Import an existing project**
2. Connect to GitHub if prompted
3. Select your `midas-market` repo
4. Fill in:
   - **Base directory**: (leave empty)
   - **Build command**: (leave empty — no build needed)
   - **Publish directory**: `netlify`
5. Click **Deploy site**

> Netlify will read the `netlify/netlify.toml` file automatically and apply the correct settings.

### 4.3 Wait for deployment
- Netlify deploys static files almost instantly (10-30 seconds)
- You'll get a URL like: `https://midas-market.netlify.app`
- Open it — you should see the 2-second loading screen, then the store

### 4.4 Alternative: Drag and drop (if you don't want GitHub for Netlify)
1. Go to **https://app.netlify.com/drop**
2. Drag the `netlify/` folder from your unzipped project onto the page
3. Done — you get a URL immediately

---

## Step 5: Connect the Netlify Shell to the Render API

This is the critical step that links the two services together.

### 5.1 Edit config.js on GitHub
1. Go to your GitHub repo
2. Navigate to `netlify/config.js`
3. Click the pencil icon (Edit)
4. Change line 30 from:
   ```javascript
   window.MM_API_BASE = '';
   ```
   to:
   ```javascript
   window.MM_API_BASE = 'https://midas-market-api.onrender.com';
   ```
   (Replace with YOUR actual Render URL from Step 3.4)
5. Commit message: `Connect to Render API`
6. Click **Commit changes**

### 5.2 Netlify auto-redeploys
- Netlify detects the GitHub push and redeploys automatically (10-30 seconds)
- Your PWA shell now calls the Render API

### 5.3 Verify the connection
1. Open your Netlify URL: `https://midas-market.netlify.app`
2. You should see:
   - 2-second loading screen with MIDAS MARKET logo
   - Then the store with 6 sample products
   - Version badge: `v2.1.0`
3. If you see "Loading products..." forever, check:
   - The Render URL in config.js is correct (no trailing slash)
   - Render service is running (check Render dashboard logs)
   - Browser console (F12) for CORS errors — your Render `CORS_ORIGIN` should be `*`

---

## Step 6: Configure Admin Settings

1. Open your Netlify URL + `/admin.html`:
   ```
   https://midas-market.netlify.app/admin.html
   ```
   > Note: the admin link is hidden from the store. You must type `/admin.html` manually.

2. Log in with the username/password you set in Render env vars

3. Go to **Settings** and configure:
   - **Branding tab**: Store name, logo upload, hero title/body
   - **Crypto Wallets tab**: USDC/LTC/USDT wallet addresses (if not set in env)
   - **Admin Contact tab**: Telegram, WhatsApp, email
   - **Auto-Payment tab**: Polygonscan/Bscscan API keys, auto-fulfill toggle
   - **Payments toggle**: ON/OFF master switch

4. Go to **Google Sheet** tab if you want to connect Google Sheets:
   - Click **Copy code** to copy the Apps Script source
   - Or click **Download Code.gs** to download the file
   - Paste into your Google Sheet's Extensions → Apps Script
   - Deploy as Web app → copy the /exec URL → paste back in the admin

5. Go to **Notifications** tab to configure email + Telegram:
   - Fill in SMTP settings (or set in Render env vars)
   - Fill in Telegram bot token (or set in Render env vars)
   - Click **Send test notification** to verify

---

## Step 7: Set Up a Custom Domain (Optional)

### Custom domain on Netlify (free)
1. Netlify dashboard → your site → **Domain settings**
2. Click **Add custom domain**
3. Enter your domain (e.g. `shop.yourdomain.com`)
4. Follow the DNS instructions (add a CNAME record)
5. Netlify provisions free SSL automatically

### Custom domain on Render (requires paid plan)
- Render's free tier doesn't support custom domains
- Upgrade to the **Starter** plan ($7/month) for custom domain support
- Or use Cloudflare as a proxy: point your domain to the Render URL

---

## Step 8: Using ngrok for Local Development

When developing locally, you can expose your local server to the internet via ngrok so the Netlify PWA can call your local API.

### 8.1 Install ngrok
- Download from https://ngrok.com/download
- Or: `npm install -g ngrok` (if you prefer npm)
- Sign up and get your authtoken: https://dashboard.ngrok.com/get-started/your-authtoken
- Configure: `ngrok config add-authtoken YOUR_TOKEN`

### 8.2 Start your local server
```bash
cd midas-market-v2.1-deploy
cp .env.example .env      # edit values
npm install
npm start
# → http://localhost:3030
```

### 8.3 Start ngrok
```bash
ngrok http 3030
```
You'll see a URL like: `https://abc-123.ngrok-free.app`

### 8.4 Point Netlify to your local server
**Option A — Edit config.js temporarily:**
```javascript
window.MM_API_BASE = 'https://abc-123.ngrok-free.app';
```

**Option B — Override at runtime without editing:**
Append `?api=https://abc-123.ngrok-free.app` to the page URL:
```
https://midas-market.netlify.app/?api=https://abc-123.ngrok-free.app
```

**Option C — Set in browser console:**
```javascript
localStorage.setItem('mm_api_url', 'https://abc-123.ngrok-free.app');
location.reload();
```

---

## Free Tier Limitations & Tips

### Render free tier
- **Spins down after 15 minutes of inactivity** — first request after spin-down takes ~30 seconds to wake up
- **750 hours/month** — enough for one always-on service
- **No persistent disk** — uploaded product images are lost on restart (use the disk add-on or external image hosting)
- **500 MB RAM** — plenty for MIDAS MARKET

**Tip:** To prevent spin-down, set up a free uptime monitor (like https://uptimerobot.com) that pings your Render URL every 10 minutes. This keeps the service warm.

### Netlify free tier
- **100 GB bandwidth/month** — plenty for a static PWA
- **300 build minutes/month** — more than enough
- **No spin-down** — static files are always served from CDN
- **Free SSL** — automatic via Let's Encrypt

---

## Troubleshooting

### Store shows "Loading products..." forever
1. Open browser console (F12 → Console)
2. Look for errors:
   - **CORS error**: Set `CORS_ORIGIN=*` in Render env vars
   - **404**: Check that `config.js` has the correct Render URL
   - **503**: Render service is spun down — wait 30s and refresh
3. Test the API directly: open `https://YOUR-RENDER-URL.onrender.com/api/products` in your browser

### Admin page won't load
- Make sure you're visiting `https://YOUR-NETLIFY-URL.netlify.app/admin.html`
- The admin link is intentionally hidden from the store for security
- Check browser console for errors

### Checkout doesn't work
- Go to admin → Settings → Payments toggle is ON
- Go to admin → Settings → Crypto Wallets tab → at least USDC address is set
- Check that the payment address is valid

### Google Sheet pull fails
- Go to admin → Google Sheet tab → check the error message
- Common fixes:
  - URL must end with `/exec` not `/dev`
  - Deploy → Manage deployments → "Who has access" = Anyone
  - After updating the script, redeploy with a new version

### Prices don't convert
- Go to admin → open a product → Quick view → add to cart
- Open cart → switch currency
- If conversion shows 0, the CoinGecko API might be rate-limited — wait 60s (prices are cached server-side)

### Images don't persist after Render restart
- Free Render tier doesn't have persistent storage
- Either add a disk (Step 3.5) or use external image URLs (Imgur, Cloudinary, etc.)

---

## Quick Reference

| What | URL |
|------|-----|
| Your Netlify store | `https://YOUR-SITE.netlify.app/` |
| Your Netlify admin | `https://YOUR-SITE.netlify.app/admin.html` |
| Your Render API | `https://YOUR-SERVICE.onrender.com/api/version` |
| Your Render API health | `https://YOUR-SERVICE.onrender.com/api/settings` |
| GitHub repo | `https://github.com/YOUR_USERNAME/midas-market` |
| Render dashboard | `https://dashboard.render.com` |
| Netlify dashboard | `https://app.netlify.com` |

### Default admin login
- Username: `admin` (or whatever you set in `ADMIN_USERNAME`)
- Password: whatever you set in `ADMIN_PASSWORD` (default: `midas2026` — **change this**)

---

## Summary Checklist

- [ ] GitHub repo created and code uploaded
- [ ] Render web service created from GitHub repo
- [ ] Render env vars set (ADMIN_PASSWORD, SESSION_SECRET, MERCHANT_USDC_ADDRESS, etc.)
- [ ] Render deployed successfully — `/api/version` returns `{"ok":true,"version":"2.1.0"}`
- [ ] Render URL noted (e.g. `https://midas-market-api.onrender.com`)
- [ ] Netlify site created from GitHub repo (publish directory: `netlify`)
- [ ] Netlify deployed successfully — loading screen appears
- [ ] `netlify/config.js` edited with Render URL → committed to GitHub
- [ ] Netlify auto-redeployed — store loads with 6 products
- [ ] Admin page works (`/admin.html`) — login succeeds
- [ ] Store settings configured (branding, wallets, contact)
- [ ] Test order placed — appears in admin dashboard within 5 seconds
- [ ] (Optional) Google Sheet connected
- [ ] (Optional) SMTP/Telegram configured in Notifications tab
- [ ] (Optional) Custom domain set up
- [ ] (Optional) Uptime monitor set up to prevent Render spin-down

You're live! 🎉
