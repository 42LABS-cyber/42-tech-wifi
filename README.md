# 42 tech WiFi (Render deployment)

A Microtick-style WiFi token portal:

- **Main page (`/`)**: users connecting to a registered WiFi enter a token key to get internet for the time and data the admin set.
- **Admin page (`/admin`)**: register networks, create token keys, see devices by status with data used and time left, disconnect devices, cancel tokens, deregister networks.
- Installable PWA with offline support. Footers include copyright and About (creator 42, contacts).

## Deploy on Render (free)

Render's free plan has no persistent disk, so data is stored in a free Postgres database. Neon is recommended.

### 1. Create a free Postgres database (Neon)
1. Sign up at https://neon.tech (free plan).
2. Create a project and copy the **connection string** (it starts with `postgres://` and ends with `sslmode=require`).

### 2. Put the code on GitHub
1. Create a new repository (private is fine).
2. Upload this project's files, or run:
   ```bash
   git init -b main
   git add .
   git commit -m "42 tech WiFi"
   git remote add origin https://github.com/YOUR-USERNAME/42-tech-wifi.git
   git push -u origin main
   ```

### 3. Create the service on Render
1. Go to https://dashboard.render.com → **New → Blueprint**, and select your repository. Render reads `render.yaml`.
2. Render asks for two values:
   - `ADMIN_PASSWORD`: choose a strong password.
   - `DATABASE_URL`: paste the Neon connection string.
3. Click **Apply**. Render builds and starts the app. Your site is at `https://42-tech-wifi.onrender.com` (or the name Render gives you).
4. Admin page: `https://YOUR-SITE.onrender.com/admin`.

Without `DATABASE_URL`, the app saves to a local file, which Render erases on every restart. Always set it on Render.

### 4. Keep the free service awake
Render free services sleep after about 15 minutes without traffic, which would stop router sync. Use a free monitor such as https://cron-job.org:
- URL: `https://YOUR-SITE.onrender.com/healthz`
- Schedule: every 10 minutes

The health check endpoint returns `{"ok":true}`. The first request after a sleep can take 30 to 60 seconds.

## Connecting your WiFi router

A website alone cannot block a WiFi network. Your router must:

1. **Redirect new clients** through the captive portal to:
   `https://YOUR-SITE.onrender.com/?network=NETWORK_ID&mac=CLIENT_MAC`
   The `NETWORK_ID` and router secret are shown on the admin page for each network.
2. **Sync every 30 to 60 seconds**:
   ```bash
   curl -s -X POST https://YOUR-SITE.onrender.com/api/gateway/sync \
     -H "Content-Type: application/json" \
     -H "X-Network-Secret: ROUTER_SECRET" \
     -d '{"devices":[{"mac":"AA:BB:CC:DD:EE:FF","ip":"192.168.1.20","bytesDown":123456,"bytesUp":7890}]}'
   ```
   The response `{"allowed":[...]}` lists the MAC addresses allowed online. Block all others.

Device byte counters should be cumulative per client (for example from iptables/nftables accounting or the router's client statistics).

## Local development

```bash
npm install
cp .env.example .env   # optional
ADMIN_PASSWORD='choose-a-password' npm start
```

Without `DATABASE_URL`, data is saved to `data.json` locally.

## Security notes

- Set a strong `ADMIN_PASSWORD` on Render.
- Each network has its own router secret. Keep it private.
- Each token is bound to the first device that uses it.
- Never commit `.env` or `data.json`.

## Project layout

```
server.js             Express API, storage (Postgres or data.json), gateway sync
render.yaml           Render Blueprint (free web service)
package.json          Dependencies (express, pg)
.env.example          Example environment variables
public/index.html     Main token page
public/admin.html     Admin page
public/main.js        Main page logic
public/admin.js       Admin page logic
public/common.js      About dialog, service worker, install button
public/styles.css     Styling (light and dark)
public/sw.js          Offline service worker
public/manifest.json  PWA manifest
public/icons/icon.svg WiFi logo icon
```

&copy; 2026 42 tech. All rights reserved. Created by 42.
