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
On launch the desktop agent shows an employee **login** (email + password). The API verifies
credentials, enforces **one active agent session per employee**, and creates a session tied to
that employee and the current machine (`deviceId` + hostname). Tokens live in the macOS
Keychain; the agent writes a short-lived identity file that `aw-server`'s forwarder attaches
to every uploaded event (`employeeId`, `deviceId`, `sessionId` + `Authorization: Bearer`).

The employee is always derived from the Bearer token → session → user. A physical Mac is not
permanently owned by one employee; different people can sign in on the same machine over time,
but only one employee may have an active session at a time, and only one employee may be signed
in on a given device at a time.

If nobody is signed in, the forwarder does not upload activity and ingest rejects the request —
there are no unclaimed (`userId: null`) events.

### Sign In / Register window
The window is a native AppKit helper (`enterprise-agent/macos_login_window.swift`, shipped
prebuilt as `bin/macos-login-window`) that calls `/api/agent/login` and `/api/agent/register`
itself, so a wrong password is shown inline. It degrades to Tk and then to plain osascript
prompts where AppKit is unavailable. Clearing **Remember Me** keeps the refresh token out of
the Keychain, so the next launch asks again.

Its styling tracks the web dashboard on purpose: the colours are the `@theme` tokens in
`client/src/index.css` and the layout follows `client/src/pages/Login.tsx`, down to the
`sterlings-logo.png` copied into `enterprise-agent/assets/`. If you restyle the web login,
update both.

**Register** is hidden unless the server opts in, because an open endpoint would let anyone
create a tracked account:

| Variable | Effect |
| --- | --- |
| `ALLOW_AGENT_SIGNUP=true` | Shows Register and enables `/api/agent/register` |
| `AGENT_SIGNUP_CODE=...` | Also requires that company code (adds the field to the form) |
| `AGENT_SIGNUP_STATUS=disabled` | Creates the account but an admin must enable it under Users |

### Sign out
After sign-in the agent shows a menu-bar item (**SW**). Use **Sign out** there (or
ActivityWatch tray → **Sterlings Sign out**, or
`python3 -m sterlings_idle_agent --logout`) to revoke the session, clear Keychain tokens
and the forwarder identity file, and show Sign In again. That is the path when the wrong
person used the Mac or the machine needs a clean handoff.

## Project layout

```
activitywatch-dashboard/
├── server/                 # Express + Mongoose + Socket.io API
│   ├── src/
│   │   ├── config/         # env loading
│   │   ├── db/             # connection + idempotent migrations
│   │   ├── models/         # User, Device, ActivityEvent, Session, AuditLog, Category, Report,
│   │   │                   #   IdleSession, BreakSession, IdleConfig, ActivityState
│   │   ├── repositories/   # all Mongoose access for the idle/attendance collections
│   │   ├── middleware/     # auth (JWT), agent auth, rbac, rate limiting, validation, errors
│   │   ├── utils/          # bcrypt, jwt, domain parsing, productivity, time, presence, idle defaults
│   │   ├── services/       # activity aggregation, dashboards, reports, idle state machine,
│   │   │                   #   idle orchestration, meeting/reading detection, attendance, sweeper
│   │   ├── controllers/    # thin idle / break / idle-config controllers
│   │   ├── routes/         # ingest, auth, agent auth, me, admin, reports, idle, breaks, idleConfig
│   │   ├── sockets/        # authenticated live activity + activity-state feed
│   │   ├── app.js          # express app assembly
│   │   ├── index.js        # bootstrap
│   │   └── seed.js         # create bootstrap admin
│   └── test/               # unit tests (node:test) for the state machine + working time
├── client/                 # Vite + React + TypeScript + Tailwind SPA
│   └── src/
│       ├── lib/            # api client, auth context, socket hooks, types
│       ├── components/     # layout, charts, activity badges, reusable UI
│       └── pages/          # login, employee + admin dashboards, activity, reports, idle settings
└── ../enterprise-agent/    # desktop idle agent (Python, macOS-first) — popup + local signals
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
normally on each employee machine. The desktop agent prompts for employee login, which
auto-binds the device. Confirm it under **Admin → Devices**.

For Mac/Windows employee installers and one-shot config scripts, see
[`../scripts/enterprise/README.md`](../scripts/enterprise/README.md) and **DEPLOY.md §8**.

### 4. Install the desktop idle agent (required for login + idle popup)

The agent signs the employee in (Keychain + forwarder identity file), shows the native
**Activity Check** popup, and reports local input recency. Without login, new installs will
not attribute activity to an employee. Without the agent at all, idle detection still works
from forwarded AFK events, but there is no popup and no auth-based device bind.

```bash
cd ../enterprise-agent
./install-macos.sh --api-url http://localhost:4000
```

See [`../enterprise-agent/README.md`](../enterprise-agent/README.md) for foreground testing,
configuration, logs and uninstall.

### 5. Run the tests

```bash
cd server && npm test          # idle state machine, classification, working-time maths
cd ../client && npm run typecheck && npm run build
```

## Roles

- **Admin** — company dashboard, all employees, live/historical activity, devices (auto-bound),
  reports (company-wide and per-employee), user management.
- **Employee** — only their own dashboard, applications, websites, timeline, productivity, and
  reports. Employees can never access another employee's data (enforced server-side; every
  `/api/me/*` query is hard-scoped to the token's user id).

## Idle & attendance

The platform separates **presence** from **activity**. They are different questions and the
UI shows both:

| Axis | Values | Source |
| --- | --- | --- |
| Presence | `online` / `offline` | `Device.lastSeen` within 5 minutes (`isOnline`, unchanged) |
| Activity | `working`, `passive_work`, `possible_idle`, `meeting`, `confirmed_idle`, `break`, `offline` | idle state machine |

**"No keyboard or mouse input" does not mean "not working."** Reading docs, reviewing a diff,
studying a PDF, watching training material and sitting in a Zoom/Teams call are all work.
Only *confirmed* idleness is ever deducted.

### State flow

```
WORKING
  ├─ no input for passiveThresholdSeconds (180s)   → PASSIVE_WORK      (counts as working)
  ├─ input resumes                                 → WORKING
  └─ no input for idleTimeoutSeconds (300s)        → evaluate:
        meeting app in foreground                   → MEETING          (no popup, counts as working)
        known reading app/site in foreground        → PASSIVE_WORK     (no popup, counts as working)
        otherwise                                   → show popup       (POSSIBLE_IDLE)

Popup "Activity Check" — "You have been inactive for a while. Are you still working?"
  ├─ Continue Working  → WORKING, no IdleSession is created
  ├─ Start Break       → BREAK + BreakSession
  └─ no answer in popupCountdownSeconds (60s) → CONFIRMED_IDLE + IdleSession (reason no_response)

CONFIRMED_IDLE
  ├─ keyboard/mouse within idleMaxSeconds (1800s)  → WORKING
  │     IdleSession closed at the input timestamp
  └─ no input for idleMaxSeconds                   → LEFT (untracked)
        IdleSession closed at popup-timeout + idleMax; never more than 30 minutes

BREAK
  └─ persists until "Resume Work". Input during a break does NOT end it.
     The confirmed-idle cap does not apply.

Confirmed idle is timed from the moment the Activity Check countdown expires,
not from last input. The first stretch of inactivity (the idle timeout plus the
popup countdown) is never billed as idle. Heartbeats only prove the agent is
alive; they do not count as work and do not end confirmed idle.
```

### Screen off / locked vs sleep / offline

| Situation | Heartbeats | Result |
| --- | --- | --- |
| Monitor off, display asleep, screen locked, machine **awake** | still arriving, AFK says `afk` | Normal idle machine runs. The popup may be invisible, so **the countdown is enforced server-side** by the sweeper — an unanswered prompt still becomes `CONFIRMED_IDLE` + an `IdleSession`. The popup is best-effort UX; confirmation is server-authoritative. |
| System sleep, hibernate, lid closed, agent killed, network loss | stop arriving | Device becomes `offline`. This is **not idle**: the machine halts, no session is opened, and any open idle/break session is closed with `endTime = Device.lastSeen` and `status = "closed_offline"`. |
| Wake up | resume | Presence returns to `online`, activity returns to `WORKING`, the input baseline is reset, and **no popup is shown on wake**. |

Offline gaps are **untracked** time: not working time, not idle time.

### Working time

Input is self-evident, but inactivity is not: an AFK period means "no keyboard or mouse for a
while", which is equally true of someone reading a spec, someone in a call, someone who went
home, and a laptop that woke itself at 4am to check mail. So inactivity has to earn its credit
(`services/workTimeService.js`):

```
credited = active input
         ∪ grace     inactivity continuing a stretch of input, up to idleTimeoutSeconds
         ∪ meetings  inactivity with a meeting app or call URL in the foreground
         ∪ reading   inactivity in a document/review context, up to passiveWorkMaxSeconds

trackedSeconds    = credited ∪ confirmed idle ∪ breaks
netWorkingSeconds = credited - confirmed idle - breaks   (= trackedSeconds - deductedSeconds)
passiveSeconds    = grace + reading credit that was not deducted
meetingSeconds    = meeting credit that was not deducted
```

Inactivity that nothing explains is left **out** of tracked time rather than credited and then
hopefully deducted. In particular an AFK period with no input adjacent to it earns nothing: the
AFK watcher measures the OS idle timer, which keeps counting while a machine sleeps, so on wake it
writes one long AFK period covering the whole time nobody was there. Treating that as work is what
turns an idle laptop into a full working day.

All of it is interval arithmetic (`utils/intervals.js`), not sums of durations, so no period can be
counted twice and time that was never credited can never be deducted. Idle and break sessions are
clipped to the queried range, and still-open sessions are clipped at "now".

`workingSeconds`, `activeSeconds` and `idleSeconds` remain raw AFK-watcher figures — `activeSeconds`
is ActivityWatch's own "time active" and `idleSeconds` is raw AFK time, which is **not** confirmed
idle and **not** work. Attendance lives in `trackedSeconds`, `netWorkingSeconds`, `passiveSeconds`,
`meetingSeconds`, `confirmedIdleSeconds` and `breakSeconds`.

### New collections

| Collection | Purpose |
| --- | --- |
| `idlesessions` | Confirmed idle periods. `status: active \| ended \| closed_offline`, `reason: no_response \| popup_disabled \| manual \| locked \| sleep \| offline_gap`, `endReason: input_resumed \| break_started \| manual \| offline_gap \| admin`. Partial unique index enforces at most one active session per device. |
| `breaksessions` | Intentional breaks, same interval shape. `reason: popup_break \| manual \| lunch \| meeting \| other`. |
| `idleconfigs` | Per-organisation idle policy. `organizationId` is nullable; the `null` document is the global policy every device inherits. |
| `activitystates` | Durable runtime state of the machine, one document per device (state, `stateSince`, `lastInputAt`, popup nonce/expiry, active session ids, sweep lease, `revision`). |

All idle writes go through `repositories/` with atomic `findOneAndUpdate`, and every state
transition is guarded by an optimistic `revision` check, so the machine is correct across
restarts and across horizontally scaled API instances.

### Configuration (admin → Idle Settings, or `GET`/`PUT /api/config/idle`)

| Field | Default | Meaning |
| --- | --- | --- |
| `passiveThresholdSeconds` | 180 | Inactivity before `PASSIVE_WORK` |
| `idleTimeoutSeconds` | 300 | Inactivity before idleness is suspected (must exceed the passive threshold) |
| `popupCountdownSeconds` | 60 | Popup countdown before idle is confirmed |
| `popupEnabled` | `true` | When off, the idle timeout confirms idle directly (`reason: popup_disabled`) |
| `passiveWorkMaxSeconds` | 1800 | Ceiling on work credited to one stretch of inactivity purely because a reading/review context was in the foreground. Meetings are not capped — a call is positive evidence of presence |
| `offlineThresholdSeconds` | 300 | Presence window used to close sessions at the offline boundary; defaults to the same 5 minutes as `isOnline` |
| `meetingApps` | zoom, ms-teams/teams, webex, skype, slack, discord, google meet, gotomeeting, bluejeans, whereby, facetime | Case-insensitive substring match against the **application name** |
| `meetingTitles` | meet.google.com, teams.microsoft.com, zoom.us/j/, webex.com/meet, whereby.com, huddle, … | Match against the **window title or URL**, for browser-based calls |
| `readingApps` | Preview, Acrobat, Skim, PDF Expert, Kindle, Books, Notion, Confluence, Obsidian, Word, Pages, Keynote, QuickTime, VLC, Figma, … | Application name |
| `readingTitles` | docs.google.com, notion.so, atlassian.net/wiki, readthedocs.io, MDN, StackOverflow, github.com/pull, `.pdf`, udemy/coursera/linkedin learning, … | Window title or URL |

### Scale

- No per-user timers in the API process. A single bounded sweeper (`idleReaperService`) re-evaluates
  devices in batches every `IDLE_SWEEP_INTERVAL_MS` (default 15s, 400 devices per sweep), claiming
  each device with a per-document lease so multiple instances never double-process one machine.
  Expiring popups are swept first with a shorter lease so confirmation is not delayed.
- Org policy is cached with a 30s TTL (and the user→organisation mapping for 5 minutes), so agent
  heartbeats do not read configuration from MongoDB on every tick.
- Compound indexes on `{userId, startTime}`, `{deviceId, status, startTime}` and a partial unique
  index on active sessions per device.

### Where the two signal paths come from

1. **Desktop agent** (`../enterprise-agent/`) posts local input recency and the foreground window
   every ~10s and shows the popup. Low latency, and the only way to render a native dialog.
2. **Sweeper fallback** derives the same signals from the `ActivityEvent` documents the ingest
   pipeline already stores (latest `afkstatus` / `currentwindow` / `web.tab.current` per host), so
   machines **without** the desktop agent are still tracked, just with up to one sweep of latency.

`routes/ingest.js` is untouched: no hook was added, and its request/response contract, validation
and writes are exactly as before. The tradeoff is the sweep interval of latency on the fallback
path, which is not user-visible because the agent path drives the popup.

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
| GET | `/api/admin/devices` | admin | List devices (auto-bound employees) |
| POST | `/api/admin/devices/:hostname/assign` | admin | Emergency rebind only (optional) |
| GET | `/api/agent/config` | public | Whether the desktop window may offer Register |
| POST | `/api/agent/login` | public | Employee desktop login + auto device bind |
| POST | `/api/agent/register` | public | Self-signup from the desktop window (off by default) |
| POST | `/api/agent/refresh` | public | Rotate access/refresh tokens |
| POST | `/api/agent/logout` | agent auth | Revoke agent session |
| POST | `/api/agent/register-device` | agent auth | Re-register device metadata |
| GET | `/api/agent/me` | agent auth | Profile + bound device |
| GET | `/api/reports?scope=&period=&userId=&format=` | auth | Reports (json/csv/xlsx/pdf) |
| POST | `/api/idle/state` | agent | Heartbeat local signals, returns state + popup directive |
| POST | `/api/idle/continue` | agent | "Continue Working" — never creates an idle session |
| POST | `/api/idle/confirm` | agent | Popup timed out (the sweeper enforces this independently) |
| POST | `/api/breaks/start` | agent or auth | Start a break |
| POST | `/api/breaks/resume` | agent or auth | Resume work, ends the break |
| GET | `/api/idle/current` | agent or auth | Current presence + activity state |
| GET | `/api/idle/sessions` | auth | Idle sessions, filtered + paginated |
| GET | `/api/breaks/sessions` | auth | Break sessions, filtered + paginated |
| GET/PUT | `/api/config/idle` | admin | Idle policy (thresholds, countdown, popup, app lists) |

Preferred agent trust model: **employee Bearer token** from `/api/agent/login` (device auto-bound).
`POST /api/events/ingest` requires that Bearer (no anonymous / `AGENT_TOKEN`-only events).
Idle and break agent routes still accept hostname + optional `AGENT_TOKEN` / `X-Agent-Token`.
Employees are always hard-scoped to their own sessions; `/api/config/idle` is admin-only.

## Scalability & future-ready

- Denormalised `userId` on events with compound indexes keeps per-user queries O(indexed).
- Models include nullable `departmentId` / `teamId` / `organizationId` for future teams,
  departments, and multi-tenant organisations. `IdleConfig.organizationId` resolves per-org with a
  global fallback, so real organisations can be introduced without touching the idle architecture.
- Stateless JWT + MongoDB allows horizontal scaling; Socket.io rooms scope the live feed and the
  `activity-state` events per employee and to admins.
- The idle machine is a pure function (`services/idleStateMachine.js`) returning side-effect
  *commands*; all effects are executed by `idleService`. New signals, states or effects are additive.
- `IdleSession` / `BreakSession` carry `reason`, `endReason` and an open `metadata` object, so
  screenshot monitoring, project/task attribution, payroll, timesheets and AI productivity scoring
  can attach to sessions without a schema migration or a change to the state machine.
