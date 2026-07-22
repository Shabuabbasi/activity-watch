# Deploy Sterlings Works Dashboard to a Server

This guide deploys the **enterprise dashboard** (`client` + `server`) from GitHub to a Linux VPS (Ubuntu 22.04 / 24.04).

**What you will end up with**

```
Browser  ──HTTPS──►  Nginx (443)
                       ├─ /           → React build (static files)
                       └─ /api + WS   → Node API (PM2 on port 4000)
                                            └─► MongoDB (Atlas or local)
```

Replace these placeholders everywhere:

| Placeholder | Example |
| --- | --- |
| `YOUR_DOMAIN` | `monitor.sterlingsworks.com` |
| `YOUR_SERVER_IP` | `203.0.113.10` |
| `YOUR_GITHUB_REPO` | `https://github.com/SterlingsTech/activity-watch.git` |
| `DEPLOY_BRANCH` | `feature/web-dashboard` (or `main` after merge) |

---

## 0. Prerequisites (on your laptop)

1. Code is pushed to GitHub (already done).
2. You have SSH access to the server:
   ```bash
   ssh root@YOUR_SERVER_IP
   # or: ssh ubuntu@YOUR_SERVER_IP
   ```
3. A domain DNS **A record** pointing `YOUR_DOMAIN` → `YOUR_SERVER_IP`.
4. A MongoDB database ready:
   - **Recommended:** [MongoDB Atlas](https://cloud.mongodb.com) free cluster, OR
   - Install MongoDB on the same server (covered in optional section).

---

## 1. Prepare the server (one-time)

SSH in, then install system packages:

```bash
sudo apt update && sudo apt upgrade -y

# Build tools + git + nginx + firewall helpers
sudo apt install -y curl git build-essential nginx ufw
```

### Install Node.js 22 (LTS)

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs

node -v   # should show v22.x
npm -v
```

### Install PM2 (keeps the API running after reboot)

```bash
sudo npm install -g pm2
```

### Open firewall ports

```bash
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
sudo ufw status
```

> Do **not** open port `4000` publicly. Nginx will proxy to it on localhost only.

---

## 2. Clone the repo from GitHub

```bash
# App lives under /var/www — adjust if you prefer another path
sudo mkdir -p /var/www
sudo chown -R $USER:$USER /var/www
cd /var/www

git clone YOUR_GITHUB_REPO activity-watch
cd activity-watch

# Use the branch that has the dashboard
git checkout DEPLOY_BRANCH
git pull origin DEPLOY_BRANCH
```

Dashboard code path:

```text
/var/www/activity-watch/activitywatch-dashboard/
├── server/     # Express API
└── client/     # React SPA
```

---

## 3. Configure and start the API (backend)

```bash
cd /var/www/activity-watch/activitywatch-dashboard/server
cp .env.example .env
nano .env
```

### Production `.env` values

```env
# --- Database ---
# Atlas example:
MONGODB_URI=mongodb+srv://USER:PASSWORD@CLUSTER.mongodb.net/activitywatch?retryWrites=true&w=majority

# --- Server ---
PORT=4000
CLIENT_ORIGIN=https://YOUR_DOMAIN
NODE_ENV=production

# --- Auth ---
# Generate with: openssl rand -hex 32
JWT_SECRET=paste-the-openssl-output-here
JWT_ACCESS_TTL=12h

# --- Bootstrap admin (first run only) ---
SEED_ADMIN_EMAIL=admin@YOUR_DOMAIN
SEED_ADMIN_PASSWORD=choose-a-strong-password
SEED_ADMIN_NAME=Company Admin
```

**Why these matter**

| Variable | Why |
| --- | --- |
| `MONGODB_URI` | Required — API will not start without it |
| `CLIENT_ORIGIN` | Must match the browser URL exactly (CORS + Socket.io) |
| `NODE_ENV=production` | Enables production checks (rejects weak `JWT_SECRET`) |
| `JWT_SECRET` | Signs login tokens — keep secret, never commit |
| `SEED_ADMIN_*` | Used only by `npm run seed` to create the first admin |

Generate a secret:

```bash
openssl rand -hex 32
```

### Install deps, seed admin, start with PM2

```bash
cd /var/www/activity-watch/activitywatch-dashboard/server
npm install --omit=dev

# Creates the bootstrap admin if it does not already exist
npm run seed

# Start API under PM2
pm2 start src/index.js --name aw-api
pm2 save
pm2 startup
# Copy/run the command PM2 prints (enables start on reboot)

# Verify
pm2 status
pm2 logs aw-api --lines 50
curl -s http://127.0.0.1:4000/api/auth/login -X POST \
  -H 'Content-Type: application/json' \
  -d '{}' || true
```

If MongoDB / JWT / env is wrong, PM2 logs will show the error immediately.

Useful PM2 commands:

```bash
pm2 restart aw-api
pm2 stop aw-api
pm2 logs aw-api
```

---

## 4. Build the frontend (client)

`VITE_API_URL` is **baked in at build time**. Set it to your public API URL (same domain via Nginx is best).

```bash
cd /var/www/activity-watch/activitywatch-dashboard/client
cp .env.example .env
nano .env
```

Set:

```env
# Same origin via Nginx reverse proxy (recommended)
VITE_API_URL=https://YOUR_DOMAIN
```

Build:

```bash
npm install
npm run build
# Output: client/dist/
ls dist
```

> If you ever change `VITE_API_URL`, you must run `npm run build` again.

---

## 5. Configure Nginx (reverse proxy + static SPA)

Create the site config:

```bash
sudo nano /etc/nginx/sites-available/activitywatch
```

Paste (replace `YOUR_DOMAIN`):

```nginx
server {
    listen 80;
    server_name YOUR_DOMAIN;

    # React production build
    root /var/www/activity-watch/activitywatch-dashboard/client/dist;
    index index.html;

    # API + Socket.io → Node (PM2)
    location /api/ {
        proxy_pass http://127.0.0.1:4000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    # Socket.io WebSocket upgrade
    location /socket.io/ {
        proxy_pass http://127.0.0.1:4000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    # SPA fallback (React Router)
    location / {
        try_files $uri $uri/ /index.html;
    }
}
```

Enable and test:

```bash
sudo ln -s /etc/nginx/sites-available/activitywatch /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl reload nginx
```

Visit `http://YOUR_DOMAIN` — you should see the login page.

---

## 6. Add HTTPS (Let's Encrypt)

```bash
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d YOUR_DOMAIN
```

Follow prompts (email + agree to terms). Certbot will update Nginx to listen on 443 and auto-renew.

Check renewal:

```bash
sudo certbot renew --dry-run
```

After HTTPS works, confirm `.env` still has:

```env
CLIENT_ORIGIN=https://YOUR_DOMAIN
```

And client `.env` has:

```env
VITE_API_URL=https://YOUR_DOMAIN
```

If you built the client with `http://` earlier, rebuild and reload Nginx:

```bash
cd /var/www/activity-watch/activitywatch-dashboard/client
# edit .env if needed
npm run build
sudo systemctl reload nginx
```

Restart API so CORS picks up `CLIENT_ORIGIN`:

```bash
pm2 restart aw-api
```

---

## 7. First login checklist

1. Open `https://YOUR_DOMAIN`
2. Log in with `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`
3. Change the password immediately under **Settings**
4. Create employees under **Users**
5. Assign machines under **Devices** once ActivityWatch starts forwarding

---

## 8. Point ActivityWatch employees at this server (Mac + Windows)

Each employee machine still runs a local ActivityWatch agent (`aw-server` + watchers).
That agent forwards heartbeats to:

```text
https://YOUR_DOMAIN/api/events/ingest
# or, until you have HTTPS:
http://YOUR_SERVER_IP/api/events/ingest
```

Full packaging / post-install docs live in the repo at:

```text
scripts/enterprise/README.md
```

### Quick configure (after ActivityWatch is installed)

**macOS**

```bash
chmod +x scripts/enterprise/postinstall-mac.sh
./scripts/enterprise/postinstall-mac.sh https://YOUR_DOMAIN/api/events/ingest
# then restart ActivityWatch / aw-server
```

Writes:

`~/Library/Application Support/activitywatch/aw-server/aw-server.toml`

**Windows (PowerShell)**

```powershell
.\scripts\enterprise\postinstall-windows.ps1 -BackendUrl "https://YOUR_DOMAIN/api/events/ingest"
# then restart ActivityWatch
```

Writes:

`%APPDATA%\activitywatch\aw-server\aw-server.toml`

### Build installers for employees

| Platform | How |
| --- | --- |
| macOS | On a Mac: `./scripts/enterprise/build-mac.sh` then `./scripts/enterprise/make-dmg-from-zip.sh` → `dist/ActivityWatch.dmg` |
| Windows | **GitHub Actions** → workflow **Enterprise Windows Agent** (or run `.\scripts\enterprise\build-windows.ps1` on a Windows PC) → `sterlingsworks-agent-setup.exe` |

Windows cannot be built on macOS. Use Actions:

1. Push the branch to GitHub.
2. **Actions** → **Enterprise Windows Agent** → **Run workflow**.
3. Download artifact `sterlingsworks-windows-agent`.

See `scripts/enterprise/README.md` for full details.

Employee flow:

1. Install the app (Mac: open DMG; Windows: run setup.exe — enable start-on-login if offered).
2. Run the matching `scripts/enterprise/postinstall-*` script once (or bake `backend_url` into `aw-server` defaults before packaging).
3. On macOS, grant **Accessibility** (and Screen Recording if prompted).
4. Admin: open **Devices**, assign the hostname to an employee.

After events arrive, assign each hostname on the **Devices** page.

---

## 9. Redeploy after new GitHub pushes

Whenever you push updates:

```bash
cd /var/www/activity-watch
git fetch origin
git checkout DEPLOY_BRANCH
git pull origin DEPLOY_BRANCH

# Backend
cd activitywatch-dashboard/server
npm install --omit=dev
pm2 restart aw-api

# Frontend
cd ../client
npm install
npm run build

sudo systemctl reload nginx
pm2 logs aw-api --lines 30
```

---

## 10. Optional: MongoDB on the same server

Only if you are **not** using Atlas:

```bash
# Ubuntu MongoDB (see https://www.mongodb.com/docs/manual/tutorial/install-mongodb-on-ubuntu/)
sudo apt install -y mongodb   # or follow official MongoDB apt repo steps
sudo systemctl enable --now mongod

# Then in server/.env:
# MONGODB_URI=mongodb://127.0.0.1:27017/activitywatch
```

Bind MongoDB to localhost only. Do not expose `27017` on the public firewall.

---

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Blank / login fails with CORS | `CLIENT_ORIGIN` must be exactly `https://YOUR_DOMAIN` (no trailing slash). Restart PM2. |
| API 502 Bad Gateway | `pm2 status` — is `aw-api` online? `pm2 logs aw-api` |
| Frontend calls `localhost:4000` | Rebuild client with correct `VITE_API_URL`, then reload Nginx |
| `Missing required environment variable` | Incomplete `server/.env` — fix and `pm2 restart aw-api` |
| `JWT_SECRET must be set...` | Set a real secret; `NODE_ENV=production` rejects the default |
| Socket / live feed dead | Nginx `/socket.io/` block missing or not upgraded — check config above |
| Certbot fails | DNS A record not pointing to this server yet |

Quick health commands:

```bash
pm2 status
curl -I https://YOUR_DOMAIN
curl -I https://YOUR_DOMAIN/api/auth/login
sudo nginx -t
sudo journalctl -u nginx -n 50
```

---

## Security checklist (production)

- [ ] Strong `JWT_SECRET` (`openssl rand -hex 32`)
- [ ] Strong seed admin password; changed after first login
- [ ] `NODE_ENV=production`
- [ ] HTTPS via Certbot
- [ ] Port 4000 **not** open in UFW
- [ ] `.env` files never committed to GitHub
- [ ] MongoDB Atlas IP allowlist includes the server (or `0.0.0.0/0` only if you accept the risk)

---

## Minimal command cheat-sheet

```bash
# First deploy (after DNS is ready)
ssh user@YOUR_SERVER_IP
sudo apt update && sudo apt install -y curl git build-essential nginx ufw
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs && sudo npm install -g pm2

cd /var/www && git clone YOUR_GITHUB_REPO activity-watch
cd activity-watch && git checkout DEPLOY_BRANCH

cd activitywatch-dashboard/server
cp .env.example .env && nano .env          # fill production values
npm install --omit=dev && npm run seed
pm2 start src/index.js --name aw-api && pm2 save && pm2 startup

cd ../client
cp .env.example .env && nano .env          # VITE_API_URL=https://YOUR_DOMAIN
npm install && npm run build

# Nginx site → enable → certbot (see sections 5–6)
sudo certbot --nginx -d YOUR_DOMAIN
```
