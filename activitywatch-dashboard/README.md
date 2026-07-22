# Sterlings Works — ActivityWatch Enterprise Monitoring

An enterprise, multi-user employee-monitoring platform built **on top of** ActivityWatch.
It reuses the existing ActivityWatch watchers and event pipeline unchanged and layers
authentication, role-based access, per-employee attribution, dashboards, and reporting
on top.

> The upstream watchers (`aw-watcher-window`, `aw-watcher-afk`, `aw-watcher-web`) and the
> local `aw-server` are **not modified in any behavioural way**. The only integration point
> is the existing heartbeat forwarder in `aw-server` (`forwarder.py`), which posts every
> event to this platform's ingest endpoint.

## Architecture

```
Employee machine (unchanged ActivityWatch)                Enterprise platform (this repo)
┌───────────────────────────────────────┐                ┌────────────────────────────────┐
│ watchers → aw-server (Flask + SQLite)  │  heartbeat     │  Express API  ──► MongoDB       │
│                    │  forwarder.py  ────┼───────────────►│  /api/events/ingest             │
└───────────────────────────────────────┘  POST JSON      │  JWT auth · RBAC · Socket.io    │
                                                           │        ▲                        │
                                                           │        │ REST + WebSocket        │
                                                           │  React + TypeScript + Tailwind  │
                                                           └────────────────────────────────┘
```

### How activity is linked to an employee
Watchers identify a machine by its **hostname** (parsed from the ActivityWatch bucket id).
An admin assigns each device to an employee on the **Devices** page. On ingest, the platform
resolves `hostname → assignedUserId` and stamps `userId` onto every event. Assigning a device
also backfills historical events for that machine. No per-machine configuration is required.

## Project layout

```
activitywatch-dashboard/
├── server/                 # Express + Mongoose + Socket.io API
│   └── src/
│       ├── config/         # env loading
│       ├── db/             # connection + idempotent migrations
│       ├── models/         # User, Device, ActivityEvent, Session, AuditLog, Category, Report
│       ├── middleware/     # auth (JWT), rbac, rate limiting, validation, errors
│       ├── utils/          # bcrypt, jwt, domain parsing, productivity scoring, time
│       ├── services/       # activity aggregation, dashboards, reports (CSV/XLSX/PDF)
│       ├── routes/         # ingest, auth, me (employee), admin, reports
│       ├── sockets/        # authenticated live activity feed
│       ├── app.js          # express app assembly
│       ├── index.js        # bootstrap
│       └── seed.js         # create bootstrap admin
└── client/                 # Vite + React + TypeScript + Tailwind SPA
    └── src/
        ├── lib/            # api client, auth context, socket hook, types
        ├── components/     # layout, charts, reusable UI
        └── pages/          # login, employee + admin dashboards, reports, etc.
```

## Deploy to a server

Code is on GitHub. For a full production deploy (clone → `.env` → PM2 → Nginx → HTTPS → ActivityWatch forwarder), follow **[DEPLOY.md](./DEPLOY.md)**.

## Getting started

### 1. Backend

```bash
cd server
cp .env.example .env      # set MONGODB_URI + a strong JWT_SECRET
npm install
npm run seed              # creates the bootstrap admin (see SEED_ADMIN_* in .env)
npm run dev               # or: npm start
```

The API listens on `http://localhost:4000`.

### 2. Frontend

```bash
cd client
cp .env.example .env      # VITE_API_URL defaults to http://localhost:4000
npm install
npm run dev               # http://localhost:5173
```

Log in with the seeded admin (default `admin` / `pass1234` — change it after
first login via **Settings**).

### 3. Connect ActivityWatch

The forked `aw-server` already forwards events. Ensure `backend_url` in the aw-server config
points at this platform (default `http://localhost:4000/api/events/ingest`). Start ActivityWatch
normally on each employee machine, then assign the device to an employee under **Devices**.

For Mac/Windows employee installers and one-shot config scripts, see
[`../scripts/enterprise/README.md`](../scripts/enterprise/README.md) and **DEPLOY.md §8**.

## Roles

- **Admin** — company dashboard, all employees, live/historical activity, device assignment,
  reports (company-wide and per-employee), user management.
- **Employee** — only their own dashboard, applications, websites, timeline, productivity, and
  reports. Employees can never access another employee's data (enforced server-side; every
  `/api/me/*` query is hard-scoped to the token's user id).

## Security

- JWT access tokens with server-side `Session` records (logout/password-change revokes them).
- bcrypt password hashing, role-based authorization, `helmet`, per-route rate limiting,
  zod input validation, and an append-only `AuditLog` of security-relevant actions.
- Browser **full URLs are stored but never exposed by default** — only the domain is shown.
  Full-URL access is gated behind the per-user `canViewFullUrls` permission.

## Key API endpoints

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| POST | `/api/auth/login` | public | Log in, returns JWT |
| POST | `/api/auth/logout` | auth | Revoke current session |
| POST | `/api/auth/change-password` | auth | Self-service password change |
| POST | `/api/events/ingest` | forwarder | ActivityWatch heartbeat ingest |
| GET | `/api/me/dashboard` | employee | Own dashboard (working/active/idle, apps, sites, timeline, productivity) |
| GET | `/api/me/{apps,websites,timeline,productivity,activity}` | employee | Own detail views |
| GET | `/api/admin/dashboard` | admin | Company dashboard + live feed |
| GET/POST | `/api/admin/users` | admin | List / create users |
| GET/PATCH | `/api/admin/users/:id` | admin | View / update a user |
| GET | `/api/admin/users/:id/{dashboard,activity}` | admin | Per-employee activity |
| GET | `/api/admin/devices` | admin | List devices |
| POST | `/api/admin/devices/:hostname/assign` | admin | Assign device to employee |
| GET | `/api/reports?scope=&period=&userId=&format=` | auth | Reports (json/csv/xlsx/pdf) |

## Scalability & future-ready

- Denormalised `userId` on events with compound indexes keeps per-user queries O(indexed).
- Models include nullable `departmentId` / `teamId` / `organizationId` for future teams,
  departments, and multi-tenant organisations.
- Stateless JWT + MongoDB allows horizontal scaling; Socket.io rooms scope the live feed
  per employee and to admins.
