# Deploy Sterlings Works Dashboard to a Server

This guide deploys the **enterprise dashboard** (`client` + `server`) from GitHub to a Linux VPS (Ubuntu 22.04 / 24.04).

**What you will end up with**

```
Browser  ──HTTPS──►  Nginx (443)
                       ├─ activity.sterlingstech.com      → React build (static)
                       └─ api-activity.sterlingstech.com  → Node API (PM2 :4000)
                                                              └─► MongoDB (Atlas or local)
```

Production hosts (this repo):

| Role | Host |
| --- | --- |
| Frontend (React SPA) | `https://activity.sterlingstech.com` |
| Backend (Express + Socket.io) | `https://api-activity.sterlingstech.com` |

Replace these placeholders everywhere:

| Placeholder | Example |
| --- | --- |
| `YOUR_DOMAIN` | `activity.sterlingstech.com` (frontend) |
| `YOUR_API_DOMAIN` | `api-activity.sterlingstech.com` (backend) |
| `YOUR_SERVER_IP` | `203.0.113.10` |
| `YOUR_GITHUB_REPO` | `https://github.com/SterlingsTech/activity-watch.git` |
| `DEPLOY_BRANCH` | `feature/web-dashboard` (or `main` after merge) |
| `REPO_ROOT` | `/var/www/activity-watch` (or wherever you cloned) |

---

## 0. Prerequisites (on your laptop)

1. Code is pushed to GitHub (already done).
2. You have SSH access to the server:
   ```bash
   ssh root@YOUR_SERVER_IP
   # or: ssh ubuntu@YOUR_SERVER_IP
   ```
3. DNS **A records** pointing both hosts at the same server IP:
   - `activity.sterlingstech.com` → `YOUR_SERVER_IP`
   - `api-activity.sterlingstech.com` → `YOUR_SERVER_IP`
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
CLIENT_ORIGIN=https://activity.sterlingstech.com
NODE_ENV=production

# --- Auth ---
# Generate with: openssl rand -hex 32
JWT_SECRET=paste-the-openssl-output-here
JWT_ACCESS_TTL=12h

# --- Desktop idle agent ---
# Required in production (API will not start without it).
# Generate with: openssl rand -hex 32
# Must match the token configured on each desktop agent.
AGENT_TOKEN=paste-the-openssl-output-here

# --- Idle sweeper ---
IDLE_REAPER_ENABLED=true
IDLE_SWEEP_INTERVAL_MS=15000
IDLE_SWEEP_BATCH_SIZE=400

# --- Bootstrap admin (first run only) ---
SEED_ADMIN_EMAIL=admin@sterlingstech.com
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
| `AGENT_TOKEN` | Optional. When set, every desktop-agent call must send `X-Agent-Token`. Must match the value configured in the agent on each machine |
| `IDLE_REAPER_ENABLED` | Enforces popup countdowns and closes sessions at offline boundaries. Keep `true` on at least one instance; safe on all of them |
| `IDLE_SWEEP_INTERVAL_MS` | How often each device is re-evaluated. Lower = faster idle confirmation, more MongoDB writes |
| `IDLE_SWEEP_BATCH_SIZE` | Devices re-evaluated per sweep. Size it so `batch × (60000 / interval)` covers your fleet each minute |
| `SEED_ADMIN_*` | Used only by `npm run seed` to create the first admin |

The idle sweeper is safe to run on every PM2 instance: each device is claimed with a
per-document lease and every transition is an idempotent, atomic update. If you scale the API
to N instances, leave `IDLE_REAPER_ENABLED=true` everywhere — the fleet is simply shared out.

On boot the API creates the global idle policy document (`idleconfigs`, `organizationId: null`)
if it does not exist, and MongoDB builds the new indexes for `idlesessions`, `breaksessions`
and `activitystates`. No manual migration step is required.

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

`VITE_API_URL` is **baked in at build time**. Point it at the public API host (not the frontend host).

```bash
cd /var/www/activity-watch/activitywatch-dashboard/client
cp .env.example .env
nano .env
```

Set:

```env
VITE_API_URL=https://api-activity.sterlingstech.com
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

## 5. Configure Nginx (two hosts)

Ready-made configs live in the repo:

```text
activitywatch-dashboard/deploy/nginx-frontend.conf   # activity.sterlingstech.com
activitywatch-dashboard/deploy/nginx-api.conf        # api-activity.sterlingstech.com
```

If the clone is **not** at `/var/www/activity-watch`, edit `root` in the frontend file first.

```bash
REPO_ROOT=/var/www/activity-watch   # change if you cloned elsewhere

sudo cp "$REPO_ROOT/activitywatch-dashboard/deploy/nginx-frontend.conf" \
        /etc/nginx/sites-available/activity-frontend
sudo cp "$REPO_ROOT/activitywatch-dashboard/deploy/nginx-api.conf" \
        /etc/nginx/sites-available/activity-api

sudo ln -sf /etc/nginx/sites-available/activity-frontend /etc/nginx/sites-enabled/
sudo ln -sf /etc/nginx/sites-available/activity-api /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl reload nginx
```

Visit `http://activity.sterlingstech.com` — you should see the login page.
Visit `http://api-activity.sterlingstech.com/health` — you should see `{"ok":true,...}`.

---

## 6. Add HTTPS (Let's Encrypt)

Issue a certificate for **each** host:

```bash
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d activity.sterlingstech.com
sudo certbot --nginx -d api-activity.sterlingstech.com
```

Follow prompts (email + agree to terms). Certbot will update Nginx to listen on 443 and auto-renew.

Check renewal:

```bash
sudo certbot renew --dry-run
```

After HTTPS works, confirm `server/.env` has:

```env
CLIENT_ORIGIN=https://activity.sterlingstech.com
```

And `client/.env` has:

```env
VITE_API_URL=https://api-activity.sterlingstech.com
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

1. Open `https://activity.sterlingstech.com`
2. Log in with `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`
3. Change the password immediately under **Settings**
4. Create employees under **Users**
5. Create employees under **Users** — each signs in on their Mac via the desktop agent (auto-binds the device)

---

## 8. Point ActivityWatch employees at this server (Mac + Windows)

Each employee machine still runs a local ActivityWatch agent (`aw-server` + watchers).
That agent forwards heartbeats to:

```text
https://api-activity.sterlingstech.com/api/events/ingest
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
./scripts/enterprise/postinstall-mac.sh https://api-activity.sterlingstech.com/api/events/ingest
# then restart ActivityWatch / aw-server
```

Writes:

`~/Library/Application Support/activitywatch/aw-server/aw-server.toml`

**Windows (PowerShell)**

```powershell
.\scripts\enterprise\postinstall-windows.ps1 -BackendUrl "https://api-activity.sterlingstech.com/api/events/ingest"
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

1. Install the app (Mac: open DMG and run **Setup SterlingsWorks.command**; Windows: run setup.exe — enable start-on-login if offered).
2. Both installers configure `backend_url` and install the bundled Activity Check popup agent. You can still bake `backend_url` into `aw-server` defaults before packaging.
3. On macOS, grant **Accessibility** (and Screen Recording if prompted).
4. Sign in when the desktop agent shows the login form — that auto-binds the Mac to the employee.
5. Confirm the device under **Admin → Devices** (employee name + last seen).

No admin “assign device” step is required for new installs.

---

## 8b. Activity Check popup agent (bundled on Mac and Windows)

On macOS, the idle/popup agent is **bundled inside** `ActivityWatch.app`:

```text
/Applications/ActivityWatch.app/Contents/Resources/enterprise-agent/
```

**Setup SterlingsWorks.command** (on the DMG) or `postinstall-mac.sh` installs it as a LaunchAgent automatically. You normally do **not** need a separate agent install.

Manual / reconfigure:

```bash
/Applications/ActivityWatch.app/Contents/Resources/enterprise/postinstall-mac.sh https://api-activity.sterlingstech.com/api/events/ingest
# with shared secret (must match AGENT_TOKEN on the server):
AGENT_TOKEN=PASTE_THE_SAME_TOKEN \
  /Applications/ActivityWatch.app/Contents/Resources/enterprise/postinstall-mac.sh \
  https://api-activity.sterlingstech.com/api/events/ingest
```

Verify:

```bash
launchctl list | grep sterlings
tail -f ~/Library/Logs/sterlings-idle-agent.log
```

Dev / foreground test from the repo:

```bash
cd enterprise-agent
python3 -m sterlings_idle_agent --api-url https://api-activity.sterlingstech.com --log-level DEBUG
```

Uninstall popup only:

```bash
/Applications/ActivityWatch.app/Contents/Resources/enterprise-agent/uninstall-macos.sh
```

Order matters: start ActivityWatch, then the desktop agent. On first launch the agent asks the
employee to sign in; that login auto-binds the device. Until signed in, events may arrive as
unclaimed hostname traffic and idle endpoints may return 404.

On Windows, `sterlingsworks-agent-setup.exe` bundles
`sterlings-idle-agent.exe`, writes `%APPDATA%\SterlingsWorks\idle-agent.json`,
starts it immediately, and adds a Startup shortcut. Its log is
`%APPDATA%\SterlingsWorks\idle-agent.log`. If the API uses `AGENT_TOKEN`, define
the matching repository Actions secret before building the installer.

The Linux popup backend exists in the same agent code but does not yet ship with
an enterprise installer (see `enterprise-agent/README.md`).

### Screen off vs sleep — what admins should expect

| The employee's machine | Dashboard shows |
| --- | --- |
| Screen off / locked / display asleep, machine awake | Presence **online**, activity walks `PASSIVE_WORK → POSSIBLE_IDLE → CONFIRMED_IDLE`. The popup is invisible, so the server confirms idle when the countdown expires. |
| Asleep / hibernating / lid closed / agent killed / offline | Presence **offline**, activity **offline (untracked)**. No idle session is created, and any open idle or break session is closed at the last heartbeat. |
| Woken up | Presence **online**, activity back to **working**, no popup on wake. |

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

## 11. Ready for ~100 employees (checklist)

Use this before rolling out to a mid-size company (~100 Macs).

### Server `.env` (production)

```bash
NODE_ENV=production
CLIENT_ORIGIN=https://activity.sterlingstech.com
JWT_SECRET=<openssl rand -hex 32>

# Fleet-safe rate limits (defaults already sized for ~100 behind one NAT)
RATE_LIMIT_GLOBAL_PER_MIN=1200
RATE_LIMIT_INGEST_PER_MIN=20000
RATE_LIMIT_AGENT_PER_MIN=8000

# Keep Mongo growth bounded
EVENT_RETENTION_DAYS=90

# After all Macs use the login-capable DMG, turn this on:
# REQUIRE_INGEST_AUTH=true
# AGENT_TOKEN=<openssl rand -hex 24>   # optional shared secret for ingest/idle

ALLOW_AGENT_SIGNUP=false
IDLE_REAPER_ENABLED=true
```

Then:

```bash
pm2 restart aw-api
curl -s https://api-activity.sterlingstech.com/health
# expect: {"ok":true,"mongo":"up",...}
```

### Mac rollout

1. Distribute the **latest** `dist/ActivityWatch.dmg` only (SSL + SW menu + login auto-start).
2. Pilot **10–15** Macs for a week.
3. Roll out in batches of **20–25**.
4. Each Mac: Setup / postinstall → Accessibility → employee **Sign in** (SW menu appears).
5. Apple Silicon: install Rosetta if needed.

### Ops expectations for 100

| Item | Guidance |
| --- | --- |
| API host | 1–2 vCPU, 2–4 GB RAM + MongoDB Atlas M10+ is enough to start |
| Health | `/health` must report `mongo: up` |
| Backups | Enable Atlas continuous backup / snapshots |
| Support | IT runs Setup script; Gatekeeper `xattr -cr` until notarized |

### Not required for 100 (but needed before ~500)

- Apple notarization / native arm64
- Redis Socket.io adapter / multi-node API
- Full MDM silent deploy

---

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Blank / login fails with CORS | `CLIENT_ORIGIN` must be exactly `https://activity.sterlingstech.com` (no trailing slash). Restart PM2. |
| API 502 Bad Gateway | `pm2 status` — is `aw-api` online? `pm2 logs aw-api` |
| Frontend calls `localhost:4000` | Rebuild client with correct `VITE_API_URL`, then reload Nginx |
| `Missing required environment variable` | Incomplete `server/.env` — fix and `pm2 restart aw-api` |
| `JWT_SECRET must be set...` | Set a real secret; `NODE_ENV=production` rejects the default |
| Socket / live feed dead | Nginx `/socket.io/` block missing or not upgraded — check config above |
| Certbot fails | DNS A record not pointing to this server yet |
| No Activity Check popup ever appears | Is the desktop agent running? `launchctl list \| grep sterlings` and `tail ~/Library/Logs/sterlings-idle-agent.log`. Also check **Idle Settings** — `popupEnabled` may be off. |
| Agent logs `unknown device hostname` (404) | Employee has not signed in on the desktop agent yet (or tokens expired). Sign in again so the device is auto-bound. |
| Agent logs `invalid agent token` (401) | Access/refresh token invalid, or legacy `AGENT_TOKEN` in `server/.env` does not match the agent config. |
| Ingest 401 after enabling REQUIRE_INGEST_AUTH | Macs must be signed in (Bearer via forwarder identity) or send `X-Agent-Token` matching `AGENT_TOKEN`. |
| Whole office agents get 429 | Ensure you deployed the fleet rate-limit skip; raise `RATE_LIMIT_*_PER_MIN` if needed. |
| Everyone shows as idle | Thresholds too aggressive, or the meeting/reading lists were emptied — review **Idle Settings**. `idleTimeoutSeconds` must exceed `passiveThresholdSeconds`. |
| Idle sessions stay `active` forever | The sweeper is off. Check `IDLE_REAPER_ENABLED` and `pm2 logs aw-api` for `Idle sweep failed`. |
| Offline time counted as idle | It should not be: check that the session has `status: closed_offline` with `endTime` equal to the device's `lastSeen`. |

Quick health commands:

```bash
pm2 status
curl -I https://activity.sterlingstech.com
curl -s https://api-activity.sterlingstech.com/health
curl -I https://api-activity.sterlingstech.com/api/auth/login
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
- [ ] `AGENT_TOKEN` set (and distributed to the agents) if you do not want the idle endpoints to be
      hostname-identified only, like `/api/events/ingest`
- [ ] Idle thresholds reviewed with HR/management before rollout — employees see the popup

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
cp .env.example .env && nano .env          # VITE_API_URL=https://api-activity.sterlingstech.com
npm install && npm run build

# Nginx sites → enable → certbot (see sections 5–6)
sudo certbot --nginx -d activity.sterlingstech.com
sudo certbot --nginx -d api-activity.sterlingstech.com
```
