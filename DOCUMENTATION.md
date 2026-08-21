# Sterlings Works — ActivityWatch Enterprise

**Project document** · August 2026

An enterprise employee activity and attendance platform built on [ActivityWatch](https://activitywatch.net). Each employee machine runs a local, privacy-preserving tracker. A signed-in desktop agent attributes that data to an employee and a central dashboard shows presence, working time, applications, websites, and reports.

| | |
|---|---|
| **Product** | Sterlings Works Activity Monitoring |
| **Base** | ActivityWatch 0.14 (MPL-2.0) |
| **License (upstream)** | Mozilla Public License 2.0 |
| **Platforms** | macOS, Windows (Linux agent supported; no installer yet) |
| **This document** | Architecture, components, data model, setup, API, security, deploy |

---

## Table of contents

1. [What this project is](#1-what-this-project-is)
2. [System architecture](#2-system-architecture)
3. [Repository map](#3-repository-map)
4. [How data moves](#4-how-data-moves)
5. [What is (and is not) recorded](#5-what-is-and-is-not-recorded)
6. [Idle, presence, and working time](#6-idle-presence-and-working-time)
7. [Roles and product surfaces](#7-roles-and-product-surfaces)
8. [Components in detail](#8-components-in-detail)
9. [Local development](#9-local-development)
10. [Employee install](#10-employee-install)
11. [Production deploy](#11-production-deploy)
12. [Configuration](#12-configuration)
13. [HTTP API](#13-http-api)
14. [Security model](#14-security-model)
15. [Build, CI, and tests](#15-build-ci-and-tests)
16. [Related docs](#16-related-docs)

---

## 1. What this project is

### The problem

Companies need a reliable picture of how time is spent on company machines — without screenshots, keylogging, or a cloud service that owns the raw data. Off-the-shelf time trackers are either closed-source (the vendor holds the data) or too technical for employees.

### The approach

1. **Local tracker (ActivityWatch)** records active window, AFK status, and (optionally) browser tab on the employee machine. Data is stored first in a local SQLite database.
2. **Forwarder** inside `aw-server` posts each accepted heartbeat to the enterprise ingest API, but only when an employee is signed in.
3. **Desktop idle agent** signs the employee in, binds the machine, reports input recency, and shows the native **Activity Check** popup.
4. **Enterprise dashboard** (Express + MongoDB + React) attributes events to users, runs an idle/attendance state machine, and serves admin and employee UIs.

ActivityWatch watchers and the local event pipeline are **not changed in behaviour**. The only server-side integration point is the existing heartbeat forwarder (`aw-server/aw_server/forwarder.py`).

### What you get

- Per-employee dashboards: working time, apps, websites, timeline, productivity
- Company admin: live feed, devices, users, idle policy, reports (JSON / CSV / XLSX / PDF)
- Idle vs break vs meeting vs reading — inactivity is not automatically “not working”
- One active agent session per employee; one signed-in employee per device
- No activity uploaded until someone signs in (no unclaimed events)

---

## 2. System architecture

```
┌──────────────────────────────── employee machine ────────────────────────────────┐
│                                                                                  │
│  aw-watcher-window ─┐                                                            │
│  aw-watcher-afk    ─┼─ heartbeats ─► aw-server (Flask + SQLite)                  │
│  aw-watcher-web    ─┘                    │                                       │
│                                          ├─ local store (events.db)              │
│                                          └─ forwarder ── POST /api/events/ingest │
│  enterprise-agent (Python, stdlib)                                               │
│    Sign In / Sign Out (Keychain)                                                 │
│    writes forwarder-identity.json  (Bearer + employeeId / deviceId / sessionId)  │
│    POST /api/idle/state  +  native Activity Check popup                          │
│  aw-qt  — tray process manager                                                   │
└──────────────────────────────────────────┬───────────────────────────────────────┘
                                           │ HTTPS
                                           ▼
┌──────────────────────────── Sterlings Works cloud ───────────────────────────────┐
│  Nginx  →  React SPA (static)                                                    │
│         →  Express API :4000  (JWT, RBAC, Socket.IO)                             │
│                    └─► MongoDB (Atlas or self-hosted)                            │
│                         Users · Devices · ActivityEvents · Sessions              │
│                         ActivityState · IdleSession · BreakSession · IdleConfig  │
└──────────────────────────────────────────────────────────────────────────────────┘
```

Two independent signal paths feed the idle machine:

| Path | Latency | What it provides |
|---|---|---|
| **Desktop agent** | ~10s heartbeat | Input recency, foreground app, native popup |
| **Sweeper fallback** | up to one sweep (default 15s) | Same signals derived from ingested AFK / window / web events — machines without the agent are still tracked, with no popup |

The ingest contract is unchanged. The sweeper never hooks into `routes/ingest.js`.

---

## 3. Repository map

This repo is the ActivityWatch meta-package (git submodules) **plus** the Sterlings Works enterprise layer.

```
activity-watch/
├── aw-core/                    # Event model, datastore, query language, transforms
├── aw-client/                  # Python client used by watchers
├── aw-server/                  # Flask REST API + SQLite + heartbeat forwarder
│   └── aw-webui/               # Upstream Vue local UI (not the enterprise dashboard)
├── aw-server-rust/             # Future default server (Rust)
├── aw-watcher-window/          # Active app + window title
├── aw-watcher-afk/             # Keyboard/mouse AFK status
├── aw-watcher-input/           # Optional input watcher
├── aw-qt/                      # System tray / process supervisor
├── aw-notify/                  # Stale-bucket notifications
├── awatcher/                   # Rust watcher bundle
│
├── activitywatch-dashboard/    # ★ Enterprise backend + React dashboard
│   ├── server/                 # Express 5 + Mongoose + Socket.IO
│   ├── client/                 # Vite + React 19 + Tailwind 4
│   ├── README.md
│   └── DEPLOY.md
├── enterprise-agent/           # ★ Desktop idle agent (Python 3.9+, stdlib)
└── scripts/enterprise/         # ★ Mac/Windows employee installers
```

★ = Sterlings Works additions.

---

## 4. How data moves

```
OS window / input
        │
        ▼
Watcher polls platform API → Event(timestamp, duration, data)
        │
        ▼
aw-client  (queued heartbeats survive server downtime)
        │  POST /api/0/buckets/{id}/heartbeat?pulsetime=N
        ▼
aw-server
        ├─ heartbeat merge: same payload within pulsetime → extend duration
        ├─ write local SQLite
        └─ if identity file exists → POST enterprise /api/events/ingest
                 Authorization: Bearer <employee access token>
                 body: source, bucket_id, event, employeeId, deviceId, sessionId

enterprise-agent (parallel, read-only of local aw-server)
        │  POST /api/idle/state  { hostname, lastInputAt, idleSeconds, foreground }
        ▼
dashboard idle state machine → ActivityView + optional popup nonce
        │
        ▼
native dialog  →  /api/idle/continue  |  /api/breaks/start  |  /api/idle/confirm
```

**Attribution rule.** The employee is always derived from the Bearer token → Session → User. A physical machine is not permanently owned by one person. Different people can sign in over time; only one employee may be signed in on a device at a time, and only one active agent session per employee.

If nobody is signed in, the forwarder does not upload, ingest rejects the request, and there are no `userId: null` events.

---

## 5. What is (and is not) recorded

### Recorded (metadata only)

| Source | Bucket type | Payload |
|---|---|---|
| Window watcher | `currentwindow` | Application name, window title |
| AFK watcher | `afkstatus` | `{ status: "afk" \| "not-afk" }` |
| Browser extension | `web.tab.current` | Tab title and URL |

### Not recorded

- Screenshots or raw pixels
- Screen recordings
- Keystroke contents (AFK only uses *time since last input*)
- Microphone / camera
- File contents

Full browser URLs are stored in MongoDB for classification but **never shown by default**. The UI shows the domain. Full-URL access is gated by the per-user `canViewFullUrls` permission.

---

## 6. Idle, presence, and working time

Presence and activity are different questions. The UI shows both.

| Axis | Values | Source |
|---|---|---|
| **Presence** | `online` / `offline` | `Device.lastSeen` within ~5 minutes |
| **Activity** | `working`, `passive_work`, `possible_idle`, `meeting`, `confirmed_idle`, `break`, `offline` | Idle state machine |

**No keyboard or mouse does not mean “not working.”** Reading docs, reviewing a diff, studying a PDF, or sitting in Zoom/Teams are work. Only *confirmed* idleness is deducted.

### State flow

```
WORKING
  ├─ no input for 180s (passiveThreshold)  → PASSIVE_WORK   (still working)
  ├─ input resumes                         → WORKING
  └─ no input for 300s (idleTimeout)       → evaluate foreground:
        meeting app/URL                    → MEETING        (no popup, working)
        reading app/site                   → PASSIVE_WORK   (no popup, working)
        otherwise                          → POSSIBLE_IDLE  (show popup)

Activity Check — “Are you still working?”
  ├─ Continue Working  → WORKING          (no IdleSession)
  ├─ Start Break       → BREAK            (BreakSession)
  └─ no answer in 60s  → CONFIRMED_IDLE   (IdleSession, reason no_response)

CONFIRMED_IDLE  — any input → WORKING immediately (session closed at input time)
BREAK           — persists until “Resume Work”, break cap, logout, or end of work hours
                  (sleep / Wi‑Fi drop does **not** end a break; confirmed idle still closes offline)
```

Confirmed idle is timed from the Activity Check timeout, so the idle timeout plus the popup countdown are never billed as idle. Confirmed idle then lasts at most `idleMaxSeconds` (30 minutes by default); keyboard/mouse activity ends it earlier. Heartbeats do not count as work.

### Screen off vs sleep

| Situation | Heartbeats | Result |
|---|---|---|
| Monitor off / locked, machine **awake** | still arriving | Idle machine runs. Popup may be invisible; the **server sweeper** still confirms idle when the countdown expires. |
| Sleep, lid closed, agent killed, network loss | stop | Device goes `offline`. **Confirmed idle** closes at `Device.lastSeen` (`closed_offline`). **Intentional breaks stay open** across the gap until Resume Work, `breakMaxSeconds` cap, logout, or end of work hours. |
| Wake | resume | Back to `online`. If a break is still open → `BREAK` (Resume Work still required). Otherwise → `WORKING`. No popup on wake. |

Offline gaps are untracked: neither working time nor idle time.

### Working-time maths

```
credited            = active input
                    ∪ grace (inactivity continuing a stretch of input, up to idleTimeout)
                    ∪ meetings (uncapped)
                    ∪ reading  (capped by passiveWorkMaxSeconds, default 30 min)

trackedSeconds      = credited ∪ confirmed idle ∪ breaks
netWorkingSeconds   = credited − confirmed idle − breaks
```

Interval arithmetic (not summed durations) so no period is counted twice. Raw ActivityWatch `activeSeconds` / `idleSeconds` remain available but are **not** attendance. Attendance lives in `trackedSeconds`, `netWorkingSeconds`, `passiveSeconds`, `meetingSeconds`, `confirmedIdleSeconds`, `breakSeconds`.

---

## 7. Roles and product surfaces

### Admin

Company dashboard, all employees, live activity feed, device list (auto-bound on agent login), user management, idle policy, company-wide and per-employee reports.

Web routes:

| Path | Page |
|---|---|
| `/login` | Sign in |
| `/admin` | Company dashboard + live feed |
| `/admin/employees` | User list / create |
| `/admin/employees/:id` | Per-employee detail |
| `/admin/devices` | Machines and bindings |
| `/admin/idle` | Idle policy |
| `/reports` | JSON / CSV / XLSX / PDF |
| `/settings` | Account settings |

### Employee

Only their own dashboard, applications, websites, timeline, productivity, and reports. Every `/api/me/*` query is hard-scoped to the token’s user id.

| Path | Page |
|---|---|
| `/` | Personal dashboard |
| `/activity` | Timeline / activity |
| `/applications` | App usage |
| `/websites` | Site usage (domains) |
| `/reports` | Own reports |
| `/profile` | Profile |

### Desktop agent

- Menu-bar item **SW** (macOS): Sign in / Sign out
- Native Sign In / Register window (AppKit; Tk / osascript fallback)
- Activity Check popup and Resume Work dialog
- Register is hidden unless the server sets `ALLOW_AGENT_SIGNUP=true`

---

## 8. Components in detail

### 8.1 ActivityWatch core

| Module | Role |
|---|---|
| `aw-core` | `Event` model, datastore (Peewee SQLite default), `query2` language, transforms |
| `aw-client` | REST wrapper, queued heartbeats (`persistqueue`), Bearer API key |
| `aw-server` | Flask-RESTX `/api/0/*`, heartbeat merge, host-header check, **forwarder** |
| `aw-server-rust` | Planned default; actix + rusqlite + `aw-sync` |
| `aw-qt` | Discovers, starts, supervises `aw-*` modules; tray + logs |
| `aw-webui` | Local Vue dashboard at `http://127.0.0.1:5600` |

Local REST (default `http://127.0.0.1:5600`):

| Endpoint | Purpose |
|---|---|
| `GET /api/0/info` | Hostname, version, device id |
| `GET/POST /api/0/buckets/` | Bucket CRUD |
| `GET/POST /api/0/buckets/{id}/events` | Events |
| `POST /api/0/buckets/{id}/heartbeat?pulsetime=` | Heartbeat merge |
| `POST /api/0/query/` | Query language |

### 8.2 Heartbeat forwarder

`aw-server/aw_server/forwarder.py` POSTs every accepted heartbeat to `backend_url` (config or `--backend-url`). When the agent has written `forwarder-identity.json`, the request includes employee identity and the session Bearer. Without that file, uploads stop and any durable backlog is discarded until someone signs in.

### 8.3 Enterprise dashboard server

**Stack:** Node.js ≥ 20.19 · Express 5 · Mongoose 9 · Socket.IO 4 · JWT · zod · helmet · express-rate-limit · bcryptjs · exceljs / pdfkit / json-2-csv

```
activitywatch-dashboard/server/src/
├── config/env.js          # typed env, fail-fast
├── db/                    # connection + idempotent migrations
├── models/                # 11 Mongoose models
├── repositories/          # idle/attendance Mongo access
├── middleware/            # JWT, agent auth, RBAC, ingest auth, rate limit, validation
├── services/              # aggregation, idle machine, attendance, sweeper, reports
├── controllers/           # thin idle / break / config
├── routes/                # ingest, auth, agent, me, admin, reports, idle, breaks
├── sockets/               # live activity + activity-state rooms
├── app.js · index.js · seed.js
└── test/                  # node:test (state machine, working time)
```

**Models**

| Model | Purpose |
|---|---|
| `User` | Employees / admins; role, permissions, org refs |
| `Device` | Hostname, sticky `assignedUserId`, last seen, event counts |
| `Session` | Access-token `jti` + hashed agent refresh tokens; TTL |
| `ActivityEvent` | Ingested AW events attributed to user + device |
| `ActivityState` | Per-device idle machine (state, popup nonce, revision, sweep lease) |
| `IdleSession` | Confirmed away periods |
| `BreakSession` | Intentional breaks |
| `IdleConfig` | Org (or global) idle policy |
| `Category` | App/site productivity overrides |
| `Report` | Cached report metadata |
| `AuditLog` | Append-only security trail |

Partial unique indexes guarantee at most one open IdleSession and one open BreakSession per device. State transitions use optimistic `revision` checks so multiple API instances stay consistent.

### 8.4 Enterprise dashboard client

**Stack:** React 19 · TypeScript · Vite 7 · Tailwind 4 · Recharts · Socket.IO client · React Router 7

Default local URL: `http://localhost:5173` (proxies API via `VITE_API_URL`, default `http://localhost:4000`).

### 8.5 Enterprise agent

Package `sterlings_idle_agent` · Python 3.9+ **standard library only** (no pip on employee machines).

On startup it is resident and unauthenticated: menu bar and loop start immediately; login happens in the background.

1. Load tokens from Keychain / Credential Manager / Secret Service.
2. Refresh if needed (`POST /api/agent/refresh`).
3. Otherwise show Sign In (`POST /api/agent/login`) — paints immediately, no network required to appear.
4. Login auto-binds `deviceId` + hostname and writes `forwarder-identity.json`.
5. Heartbeats start only after a real session exists.

Closing Sign In is **not** an error: the agent stays in `DECLINED`, heartbeats stay off, and **Sign in…** on the menu bar reopens the window. Automatic re-prompt after a decline waits `reauthDeclineCooldownSeconds` (default 8 hours) so a reboot does not nag; the menu item always bypasses that.

Resilience: JSONL decision queue with exponential backoff, single-instance lock, HTTP timeouts, macOS `HIDIdleTime` fallback if aw-server is down.

Install:

| OS | Mechanism |
|---|---|
| macOS | LaunchAgent `com.sterlingsworks.idleagent` (`./install-macos.sh`) |
| Windows | Bundled `sterlings-idle-agent.exe` + Startup shortcut (Inno Setup) |
| Linux | systemd user unit or XDG autostart (no installer yet) |

---

## 9. Local development

### Prerequisites

- Python 3.13+ and Poetry (ActivityWatch)
- Node.js 20.19+ or 22+ (dashboard)
- MongoDB (local or Atlas)
- Git

### A. ActivityWatch (local tracker)

```bash
cd activity-watch
python -m venv .venv
source .venv/bin/activate
poetry install
# or: pip install -e ./aw-core ./aw-client ./aw-server ./aw-watcher-afk ./aw-watcher-window

cd aw-server/aw-webui && npm install && cd ../..

aw-server --testing --host 127.0.0.1 --port 5600
# other terminals:
aw-watcher-window --testing --host 127.0.0.1 --port 5600 --poll-time 2
aw-watcher-afk --testing --host 127.0.0.1 --port 5600
```

Server: **http://127.0.0.1:5600** · local UI: **http://127.0.0.1:5600** (or `npm run serve` in `aw-webui` on :8080).

macOS: grant the terminal **Automation → System Events** and **Accessibility** or the window watcher cannot read titles.

Full walkthrough: [GETTING_STARTED.md](./GETTING_STARTED.md).

### B. Enterprise dashboard

```bash
# API
cd activitywatch-dashboard/server
cp .env.example .env          # set MONGODB_URI and JWT_SECRET
npm install
npm run seed                  # bootstrap admin
npm run dev                   # http://localhost:4000

# UI
cd ../client
cp .env.example .env          # VITE_API_URL=http://localhost:4000
npm install
npm run dev                   # http://localhost:5173
```

Log in with the seeded admin (`SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` in `.env`). Change the password after first login.

### C. Desktop agent (foreground)

```bash
cd enterprise-agent
./run-agent.sh --api-url http://localhost:4000 --log-level DEBUG
# or one cycle:
./run-agent.sh --once --api-url http://localhost:4000 --log-level DEBUG
```

Point aw-server `backend_url` at `http://localhost:4000/api/events/ingest`. After agent login, events appear under **Admin → Devices**.

### Smoke checks

```bash
curl http://127.0.0.1:5600/api/0/info
curl http://localhost:4000/api/agent/config
cd activitywatch-dashboard/server && npm test
cd ../client && npm run typecheck && npm run build
```

---

## 10. Employee install

There is **no built-in ingest URL**. Every build or post-install script must be given the live HTTPS ingest endpoint, e.g. `https://monitor.example.com/api/events/ingest`.

### macOS

1. Build / take `dist/ActivityWatch.dmg` (`scripts/enterprise/make-dmg-from-zip.sh`).
2. Drag **ActivityWatch.app** to `/Applications` (do not run from the DMG).
3. Run **Setup SterlingsWorks.command** (or `postinstall-mac.sh`) — writes `backend_url` and installs the idle agent LaunchAgent.
4. Allow **Accessibility** (and Screen Recording if prompted).
5. Sign in when the agent window appears.

Builds are **not Apple-signed**. For internal tests, `xattr -dr com.apple.quarantine` is required. Production rollout needs a Developer ID certificate and notarization.

### Windows

Build on a Windows PC **or** GitHub Actions (**Enterprise Windows Agent** workflow). You cannot produce the `.exe` on macOS locally.

```bash
gh workflow run "Enterprise Windows Agent" \
  -f backend_url=https://YOUR_DOMAIN/api/events/ingest
```

`sterlingsworks-agent-setup.exe`:

- Installs under `%LOCALAPPDATA%\SterlingsWorksAgent`
- Writes aw-server `backend_url` and idle-agent `apiUrl`
- Starts tray ActivityWatch + idle agent
- Silent: `sterlingsworks-agent-setup.exe /SILENT`

If the server sets `AGENT_TOKEN`, add a GitHub Actions secret of the same name before building.

Details: [scripts/enterprise/README.md](./scripts/enterprise/README.md).

### After install

| OS | AW config | Agent log |
|---|---|---|
| macOS | `~/Library/Application Support/activitywatch/aw-server/aw-server.toml` | `~/Library/Logs/sterlings-idle-agent.log` |
| Windows | `%APPDATA%\activitywatch\aw-server\aw-server.toml` | `%APPDATA%\SterlingsWorks\idle-agent.log` |

Sign out: agent menu **Sign out**, or ActivityWatch tray → **Sterlings Sign out**, or `python3 -m sterlings_idle_agent --logout`.

---

## 11. Production deploy

Target: Linux VPS (Ubuntu 22.04 / 24.04).

```
Browser  ──HTTPS──►  Nginx :443
                       ├─ activity.sterlingstech.com      → React build (static)
                       └─ api-activity.sterlingstech.com  → Node API (PM2, localhost:4000)
                                                              └─► MongoDB Atlas (recommended)
```

High-level steps (full guide: [activitywatch-dashboard/DEPLOY.md](./activitywatch-dashboard/DEPLOY.md)):

1. DNS A records for `activity.sterlingstech.com` and `api-activity.sterlingstech.com` → server IP.
2. Install Node 22, nginx, ufw, PM2. Do **not** expose port 4000.
3. Clone repo, configure `server/.env` (`MONGODB_URI`, strong `JWT_SECRET` + `AGENT_TOKEN`, `CLIENT_ORIGIN=https://activity.sterlingstech.com`).
4. `npm run seed` once, then `pm2 start`.
5. Build the client with `VITE_API_URL=https://api-activity.sterlingstech.com`; nginx serves `client/dist` on the frontend host and proxies the API host to Node.
6. Let’s Encrypt (certbot) for **both** hosts.
7. Build employee agents with ingest URL `https://api-activity.sterlingstech.com/api/events/ingest`.

---

## 12. Configuration

### Dashboard server (`.env`)

| Variable | Default | Meaning |
|---|---|---|
| `MONGODB_URI` | required | Mongo connection string |
| `PORT` | `4000` | API listen port |
| `CLIENT_ORIGIN` | `http://localhost:5173` | CORS / cookies origin |
| `JWT_SECRET` | required in prod | Access-token signing |
| `JWT_ACCESS_TTL` | `12h` | Access token lifetime |
| `JWT_REFRESH_TTL` | `30d` | Agent refresh token lifetime |
| `AGENT_TOKEN` | empty | Optional shared secret for idle/break agent routes |
| `ALLOW_AGENT_SIGNUP` | false | Show Register on the desktop window |
| `AGENT_SIGNUP_CODE` | empty | Extra company code on Register |
| `AGENT_SIGNUP_STATUS` | `active` | `disabled` = admin must enable the new user |
| `IDLE_REAPER_ENABLED` | true | Server-side popup countdown + offline close |
| `IDLE_SWEEP_INTERVAL_MS` | `15000` | Sweeper tick |
| `IDLE_SWEEP_BATCH_SIZE` | `400` | Devices per tick |
| `EVENT_RETENTION_DAYS` | `90` | `0` disables deletion |
| `RATE_LIMIT_GLOBAL_PER_MIN` | `1200` | Browser routes |
| `RATE_LIMIT_INGEST_PER_MIN` | `20000` | Fleet ingest |
| `RATE_LIMIT_AGENT_PER_MIN` | `8000` | Fleet agent |
| `REPORT_TIMEZONE` | process local | IANA zone for day/week/month bounds |
| `SEED_ADMIN_*` | — | Bootstrap admin for `npm run seed` |

### Idle policy (Admin → Idle Settings, or `GET`/`PUT /api/config/idle`)

| Field | Default | Meaning |
|---|---|---|
| `passiveThresholdSeconds` | 180 | Inactivity → `PASSIVE_WORK` |
| `idleTimeoutSeconds` | 300 | Inactivity → suspect idle (must exceed passive) |
| `popupCountdownSeconds` | 60 | Time to answer before confirm |
| `popupEnabled` | true | Off → confirm immediately (`popup_disabled`) |
| `passiveWorkMaxSeconds` | 1800 | Cap on reading-credit stretches; meetings uncapped |
| `offlineThresholdSeconds` | 300 | Presence window |
| `meetingApps` / `meetingTitles` | Zoom, Teams, Meet, … | Foreground meeting matchers |
| `readingApps` / `readingTitles` | Preview, Notion, GitHub PRs, PDFs, … | Reading/review matchers |

### Agent config

macOS: `~/Library/Application Support/SterlingsWorks/idle-agent.json`  
Windows: `%APPDATA%\SterlingsWorks\idle-agent.json`

Precedence: defaults < file < env (`STERLINGS_API_URL`, …) < CLI flags.

---

## 13. HTTP API

Base URL: `http://localhost:4000` (dev) or `https://YOUR_DOMAIN` (prod). JSON unless noted.

### Auth and agent

| Method | Path | Access | Purpose |
|---|---|---|---|
| POST | `/api/auth/login` | public | Web login → JWT |
| POST | `/api/auth/logout` | auth | Revoke session |
| POST | `/api/auth/change-password` | auth | Self-service |
| GET | `/api/agent/config` | public | Whether Register is offered |
| POST | `/api/agent/login` | public | Desktop login + auto device bind |
| POST | `/api/agent/register` | public | Self-signup (off by default) |
| POST | `/api/agent/refresh` | public | Rotate tokens |
| POST | `/api/agent/logout` | agent | Revoke agent session |
| GET | `/api/agent/me` | agent | Profile + bound device |

### Ingest and live data

| Method | Path | Access | Purpose |
|---|---|---|---|
| POST | `/api/events/ingest` | employee Bearer | AW heartbeat ingest |
| GET | `/api/me/dashboard` | employee | Own dashboard |
| GET | `/api/me/{apps,websites,timeline,productivity,activity}` | employee | Own detail |
| GET | `/api/admin/dashboard` | admin | Company + live feed |
| GET/POST | `/api/admin/users` | admin | List / create |
| GET/PATCH | `/api/admin/users/:id` | admin | View / update |
| GET | `/api/admin/users/:id/{dashboard,activity}` | admin | Per-employee |
| GET | `/api/admin/devices` | admin | Devices |
| POST | `/api/admin/devices/:hostname/assign` | admin | Emergency rebind |
| GET | `/api/reports` | auth | `scope`, `period`, `userId`, `format` |

### Idle and breaks

| Method | Path | Access | Purpose |
|---|---|---|---|
| POST | `/api/idle/state` | agent | Heartbeat local signals |
| POST | `/api/idle/continue` | agent | Continue working |
| POST | `/api/idle/confirm` | agent | Popup timed out |
| POST | `/api/breaks/start` | agent or auth | Start break |
| POST | `/api/breaks/resume` | agent or auth | Resume work |
| GET | `/api/idle/current` | agent or auth | Current presence + activity |
| GET | `/api/idle/sessions` | auth | Idle history |
| GET | `/api/breaks/sessions` | auth | Break history |
| GET/PUT | `/api/config/idle` | admin | Idle policy |

Preferred trust model: **employee Bearer** from `/api/agent/login`. Ingest always requires that Bearer. Idle/break agent routes may also accept hostname + optional `X-Agent-Token`.

Live updates: authenticated Socket.IO rooms for activity and `activity-state`, scoped per employee and to admins.

---

## 14. Security model

**Local ActivityWatch**

- Data stays on the machine first.
- Watchers use a locally generated API key (`Authorization: Bearer`).
- Host-header check blocks DNS rebinding (unless bound to `0.0.0.0`).
- CORS limited to testing origins and browser-extension schemes.

**Enterprise platform**

- JWT access tokens with server-side `Session` rows — logout and password change revoke them.
- Agent refresh tokens are opaque and hashed at rest.
- Passwords hashed with bcrypt.
- Role-based authorization on every route; employees cannot query another user.
- `helmet`, per-route rate limits, zod validation, append-only `AuditLog`.
- Ingest rejects unauthenticated / unclaimed events.
- Agent signup is off unless explicitly enabled; optional company code.
- Tokens in OS secret stores (Keychain, Windows Credential Manager, Linux Secret Service), not plaintext when the store is available.

**Operational**

- Do not expose API port 4000 publicly.
- Use a strong `JWT_SECRET` and `SEED_ADMIN_PASSWORD` in production.
- Rotate `AGENT_SIGNUP_CODE` if used.
- macOS employee builds should be signed and notarized before wide rollout.

---

## 15. Build, CI, and tests

### CI (`.github/workflows/ci.yml`)

Runs on PRs and pushes to `main` that touch the dashboard or agent:

| Job | What |
|---|---|
| `server-test` | `npm test` + `npm run lint` (Node 22) |
| `client-check` | `npm run typecheck` + `npm run build` |
| `agent-check` | Python 3.12 import / smoke (agent has no pytest suite yet) |

Windows installer is a **separate** workflow: `.github/workflows/enterprise-windows.yml`.

### Commands

```bash
# Dashboard
cd activitywatch-dashboard/server && npm test && npm run lint
cd ../client && npm run typecheck && npm run build

# ActivityWatch (Python)
cd aw-core && pytest
cd ../aw-server && pytest

# Rust server
cd aw-server-rust && cargo test
```

---

## 16. Related docs

| Document | When to use it |
|---|---|
| [USER_GUIDE.md](./USER_GUIDE.md) | Employee and admin how-to (install, sign-in, Activity Check, dashboard) |
| [GETTING_STARTED.md](./GETTING_STARTED.md) | Run upstream ActivityWatch locally |
| [PROJECT_SUMMARY.md](./PROJECT_SUMMARY.md) | Deep technical inventory of every module |
| [activitywatch-dashboard/README.md](./activitywatch-dashboard/README.md) | Dashboard architecture, idle maths, API list |
| [activitywatch-dashboard/DEPLOY.md](./activitywatch-dashboard/DEPLOY.md) | Production VPS deploy (Nginx, PM2, TLS) |
| [enterprise-agent/README.md](./enterprise-agent/README.md) | Agent install, config, troubleshooting |
| [scripts/enterprise/README.md](./scripts/enterprise/README.md) | Mac/Windows employee packages |
| [README.md](./README.md) | Upstream ActivityWatch overview |
| [CONTRIBUTING.md](./CONTRIBUTING.md) | Upstream contribution guide |
| [SECURITY.md](./SECURITY.md) | Upstream security policy |
| https://docs.activitywatch.net | Official ActivityWatch documentation |

---

*This document describes the Sterlings Works fork of ActivityWatch as of August 2026. For behavioural detail of idle confirmation, working-time intervals, and agent auth, the dashboard and agent READMEs are the source of truth.*
