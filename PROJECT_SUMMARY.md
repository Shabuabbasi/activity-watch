# ActivityWatch — Complete Project Summary

> Generated from a full codebase analysis of the `activity-watch` repository at
> `/Users/sterlings/Desktop/activity-watch/activity-watch`.

## 1. What Is ActivityWatch?

ActivityWatch is a **free, open-source, privacy-first automated time tracker**. It records
what you do on your computer (active application/window, browser tabs, keyboard/mouse
activity) and stores that data **locally on your machine**, so the user fully owns their data.

It is cross-platform (Windows, macOS, Linux, Android), extensible via a pluggable "watcher"
architecture, and ships with a REST API, a query language, and a web dashboard.

**Version:** `0.14.0` · **License:** MPL-2.0 · **Meta-repo:** bundles official modules as git submodules.

---

## 2. High-Level Architecture

```
┌───────────────────────────────────────────────────────────────┐
│                    aw-qt (process manager/tray)                │
│        starts/stops: aw-server, watchers, aw-notify            │
└───────┬───────────────┬──────────────────┬────────────────────┘
        │ manages       │ manages          │ manages
        ▼               ▼                  ▼
┌──────────────┐  ┌───────────────┐  ┌───────────────┐
│ aw-watcher-* │  │  aw-notify    │  │ aw-webui      │
│ (data source)│  │ (notifications)│  │ (frontend)    │
└──────┬───────┘  └───────┬───────┘  └───────┬───────┘
       │ heartbeats       │ queries          │ queries (HTTP)
       ▼                  ▼                  ▼
┌───────────────────────────────────────────────────────────────┐
│         aw-server (Python)  /  aw-server-rust (Rust)          │
│   REST API  →  ServerAPI  →  Datastore  →  Storage            │
│   Query engine (aw_query) · Transform (aw_transform)          │
└───────────────────────────┬───────────────────────────────────┘
                            ▼
                 ┌─────────────────────┐
                 │ SQLite (events.db)  │   ← local-first storage
                 └─────────────────────┘
```

Plus **enterprise extensions** added in this fork:
- **aw-server forwarder** → mirrors heartbeats to a backend URL
- **activitywatch-dashboard** → Express + MongoDB enterprise backend + React dashboard
- **enterprise-agent** → desktop idle agent that reports to the dashboard and shows popups

---

## 3. Component Inventory

### 3.1 Core Library — `aw-core`
Python library providing the shared data models and storage abstraction. No runnable modules.

| Module | Purpose |
|---|---|
| `aw_core/models.py` | `Event` (timestamp, duration, data dict + optional id) |
| `aw_core/schema.py` | JSON Schemas for `event`, `bucket`, `export` (used by Swagger/RESTx) |
| `aw_core/dirs.py`, `config.py`, `log.py` | Cross-platform data dirs, config loading, JSON logging |
| `aw_datastore/` | `Datastore` + `Bucket` abstraction over pluggable storage |
| `aw_datastore/storages/` | `sqlite` (raw SQL), `peewee` (ORM, default), `memory` |
| `aw_query/` | The `query2` query language — parser + interpreter + functions |
| `aw_transform/` | Event transforms: `heartbeat_merge`, `classify`, `flood`, `simplify`, `merge_events_by_keys`, `filter_keyvals`, `chunk_events_by_key`, `split_url_events`, `union_no_overlap`, `sort_by`, `filter_period_intersect`, `merge_subwatcher_fields` |

**Key data model (Event):**
- `id` — assigned by the datastore on insert
- `timestamp` — RFC 3339 / ISO-8601 datetime, UTC, millisecond resolution
- `duration` — timedelta; `0` for heartbeats
- `data` — arbitrary JSON payload (e.g. `{"app": "...", "title": "..."}`)

### 3.2 Client Library — `aw-client` (Python)
`ActivityWatchClient` wraps the server REST API for watcher authors.

| Capability | Details |
|---|---|
| `heartbeat()` | Send heartbeat (merges locally when `queued=True`) |
| Buckets | `create_bucket`, `get_buckets`, `delete_bucket`, `setup_bucket` |
| Events | `get_events`, `insert_event(s)`, `delete_event`, `get_eventcount` |
| Query | `query()` → POST to `/api/0/query/` |
| Export/Import | `export_all`, `export_bucket`, `import_bucket` |
| Settings | `get_setting`, `set_setting` |
| `RequestQueue` | Background thread + `persistqueue` (SQLite-backed FIFO) so heartbeats survive server downtime |
| Auth | Reads local API key, sends `Authorization: Bearer <key>` |

There is also **`aw-client-rust`** inside `aw-server-rust` for Rust watchers.

### 3.3 Server — `aw-server` (Python, default)
Flask + Flask-RESTX app exposing the REST API, serving the web UI, storing data.

**Pipeline:** HTTP → `rest.py` (Flask-RESTX resources) → `ServerAPI` → `Datastore` → storage backend.

**REST API (`/api/0/...`):**

| Endpoint | Methods | Purpose |
|---|---|---|
| `/info` | GET | hostname, version, testing flag, device_id |
| `/buckets/` | GET | all buckets + `last_updated` |
| `/buckets/{id}` | GET/POST/PUT/DELETE | bucket metadata CRUD |
| `/buckets/{id}/events` | GET/POST | list / create events |
| `/buckets/{id}/events/count` | GET | event count in range |
| `/buckets/{id}/events/{event_id}` | GET/DELETE | single event |
| `/buckets/{id}/heartbeat?pulsetime=` | POST | heartbeat merge logic |
| `/query/` | POST | run query2 over timeperiods |
| `/export` · `/buckets/{id}/export` | GET | JSON export with attachment |
| `/import` | POST | import exported buckets |
| `/settings[/{key}]` | GET/POST | key-value settings |
| `/log` | GET | server log (JSON lines) |

**Heartbeat semantics** (`ServerAPI.heartbeat`):
- If `data` equals the last event and within `pulsetime` → merge (extend duration) and `replace_last`.
- Otherwise → insert a new event.
- Protected by a class-level lock (thread-safe).

**Other features:**
- Host-header check (DNS-rebinding protection), CORS for testing + browser extensions.
- `--backend-url` **forwarder**: every accepted heartbeat is also POSTed to a backend URL (used to pipe AW data into the enterprise dashboard).
- Storage: `sqlite`, `peewee` (default), `memory`, MongoDB (optional) — chosen via config/`--storage`.

### 3.4 Server — `aw-server-rust` (future default)
Rust implementation, performance-focused.

**Crates:**
- `aw-models` — `Event`, `Bucket`, `BucketMetadata`, `TimeInterval`, `DurationSerialization`, `QueryView`
- `aw-datastore` — SQLite via `rusqlite`; schema versioning/migrations (v0→v5); bucket cache; heartbeat merge; key-value store; legacy import; privacy filter
- `aw-query` — full lexer/parser/interpreter for the query language (AST, functions, datatypes)
- `aw-transform` — Rust port of transforms (heartbeat, classify, chunk, merge, flood, split_url, …)
- `aw-sync` — sync engine: push/pull buckets to a sync folder (Dropbox/Syncthing), access methods, Android support
- `aw-server` — actix-based REST API + serves web UI; endpoints: apikey, bucket, cors, export, import, query, settings
- `aw-client-rust` — client library for watchers

**SQLite schema (Rust server):**
- `buckets(id, name, type, client, hostname, created, data)`
- `events(id, bucketrow FK, starttime INTEGER(ns), endtime INTEGER(ns), data TEXT)`
- `key_value(key, value, last_modified)`
- Composite index `(bucketrow, starttime DESC, endtime)`

### 3.5 Watchers (data sources)

| Watcher | Type | What it records |
|---|---|---|
| `aw-watcher-window` | `currentwindow` | Active app + window title, polled every N seconds (macOS: Swift/AppleScript strategies; Linux: X11; Windows) |
| `aw-watcher-afk` | `afkstatus` | `{"status": "afk"\|"not-afk"}` derived from seconds-since-last-input (platform backends: Windows, macOS, Linux) |
| `aw-watcher-input` | — | Keyboard/mouse input events (fork addition, Python) |
| `awatcher` (Rust) | — | Rust watcher binary (fork addition) with `watchers/` subcrates |
| `aw-notify` (Rust) | — | System notifications when buckets are idle/stale (queries aw-server) |

Watchers all follow the same pattern:
1. `ActivityWatchClient(...)` → `create_bucket(id, type, queued=True)`
2. Poll platform API → build `Event(timestamp, data)`
3. `client.heartbeat(bucket_id, event, pulsetime, queued=True)`

### 3.6 Process Manager — `aw-qt`
System tray app that **discovers, starts, stops and supervises** all `aw-*` modules
(bundled executables or found in PATH). Autostarts `aw-server` before watchers,
detects external servers (probes `/api/0/info`), restarts crashed modules, and
provides a tray menu + log viewer.

### 3.7 Web UI — `aw-webui`
Modern frontend served by both servers.

**Stack:** Vue 2.7 + TypeScript + Vuex/Pinia + Bootstrap 4 + Chart.js + vis-timeline + d3 (sunburst).

**Views:** Activity dashboard (timeline, app usage, categories), Bucket browser, Raw events, Query explorer, Timeline export, Settings.
**Components:** `CategoryEditTree`, `EventEditor`, `StopwatchEntry`, `SelectableVisualization`, `BucketMerge`, `BucketValidate`, `UserSatisfactionPoll`, etc.

---

## 4. Fork-Specific Additions (SterlingsWorks)

This fork adds an **enterprise attendance/productivity layer** on top of base ActivityWatch.

### 4.1 `enterprise-agent` (Python, stdlib-only desktop agent)
Read-only client of local aw-server (`GET /api/0/buckets/`, AFK + window + web buckets)
that derives idle state and reports to the dashboard API:

- `POST /api/idle/state` — `hostname`, `lastInputAt`, `idleSeconds`, `foreground`, `agentVersion`
- `POST /api/idle/continue`, `/api/breaks/start`, `/api/breaks/resume`, `/api/idle/confirm`
- Auth: Keychain/refresh-token login flow → Bearer token + identity file for the aw-server forwarder
- Shows native **Activity Check popups** (osascript / PowerShell / zenity) driven by a `nonce` from the server
- Resilience: persistent offline decision queue with exponential backoff, single-instance lock, macOS `HIDIdleTime` fallback
- Install: LaunchAgent (macOS), startup shortcut (Windows), systemd user unit (Linux)

### 4.2 `activitywatch-dashboard` (enterprise backend + React dashboard)
**Server** — Express 5 + Mongoose (MongoDB) + Socket.IO + JWT + zod + helmet + rate-limit.

| Model | Purpose |
|---|---|
| `User` | Employees/admins; roles, permissions, org hierarchy refs |
| `Device` | Machine records; sticky `assignedUserId`, hostname, event counts |
| `Session` | Issued access tokens (`jti`); TTL expiry; agent refresh tokens |
| `ActivityEvent` | Ingested AW events (window/afk/web) attributed to user/device |
| `ActivityState` | Durable per-device idle state machine with popup nonce + revision guard |
| `IdleSession` | Confirmed away periods (deducted from working time) |
| `BreakSession` | Intentional breaks (only end on resume) |
| `IdleConfig` | Per-org idle policy (thresholds, popup countdown, meeting/reading matchers) |
| `Category` | Productivity overrides (`productive`/`neutral`/`distracting`) |
| `Report` | Cached report generation metadata (json/csv/xlsx/pdf) |
| `AuditLog` | Append-only security trail |

**Client** — React 19 + TypeScript + Vite + Tailwind 4 + Recharts + Socket.IO.

### 4.3 Forwarder
`aw-server` `--backend-url` POSTs every accepted heartbeat to the enterprise backend, with
identity attached when the agent has written `forwarder-identity.json`.

### 4.4 `awatcher` (Rust)
New Rust watcher crate with pluggable `watchers/` sub-crates and a bundle module.

---

## 5. Data Flow (Event Lifecycle)

```
Platform event (window change / input idle)
      │
      ▼
Watcher polls platform API ────────────────────────┐
      │                                            │
      ▼                                            ▼
Event(timestamp, duration, data)          aw-notify queries server
      │                                            │
      ▼                                            │
aw-client (queued heartbeats, persistqueue)        │
      │  POST /api/0/buckets/{id}/heartbeat?pulsetime=N
      ▼                                            │
aw-server  ── heartbeat merge (same data → extend) │
      │                                            │
      ├─► SQLite/Peewee datastore (local storage) ◄┘
      │
      ├─► forwarder ──► enterprise dashboard (MongoDB)
      │
      └─► enterprise-agent ── POST /api/idle/state ─► dashboard idle state machine
                                                    │
                                                    ▼
                          popup nonce ──► native popup on user's desktop
```

---

## 6. Storage Details

### Python server — Peewee (default)
```
bucketmodel(key PK, id UNIQUE, created, name, type, client, hostname, datastr)
eventmodel(id PK AUTOINCREMENT, bucket FK, timestamp, duration DECIMAL, datastr)
```
WAL journal mode. Range queries use a julianday-based helper for `endtime` overlap checks
(`_where_range`) and clip events to the query range.

### Python server — raw SQLite (`SqliteStorage`)
```
buckets(rowid PK, id UNIQUE, name, type, client, hostname, created, datastr)
events(id PK, bucketrow FK, starttime µs, endtime µs, datastr)
```
Indexes on `(bucketrow, starttime)` and `(bucketrow, endtime)`, lazy batching commits.

### Rust server — SQLite (nanosecond timestamps)
```
buckets(id PK AUTOINCREMENT, name UNIQUE, type, client, hostname, created, data)
events(id PK, bucketrow FK, starttime ns, endtime ns, data TEXT)
key_value(key PK, value, last_modified)
```
Composite index `(bucketrow, starttime DESC, endtime)`; in-memory bucket cache; DB version 5.

### Dashboard — MongoDB (Mongoose)
Collections for all 11 models listed in §4.2, with dedicated indexes for time-range and
per-user/per-device query patterns, plus partial unique indexes to guarantee a single open
IdleSession/BreakSession per device.

---

## 7. Security & Privacy Model

- **Local-first:** data stored on the user's machine by default; no cloud.
- **API key:** watchers authenticate with a locally generated server API key (`Authorization: Bearer`).
- **Host-header check:** blocks DNS-rebinding attacks (except when bound to `0.0.0.0`).
- **CORS** restricted to testing origins + `moz-extension://*` by default.
- **No screen capture:** only metadata (titles, app names, statuses) is recorded — never raw pixels/screenshots/recordings (confirmed by code analysis).

---

## 8. Build & Run

- **Backend:** Poetry (`pyproject.toml`), Python ≥ 3.9. `make build` / `pyinstaller` packaging.
- **Frontend:** `aw-webui` (Vue 2, webpack/vite), `activitywatch-dashboard/client` (React 19 + Vite).
- **Rust:** cargo workspace in `aw-server-rust/`; `aw-notify`, `awatcher` also Rust.
- **Run:** `aw-qt` launches everything; or manually `aw-server --testing --port 5600`, then watchers.
- **Tests:** pytest per Python module (`aw-core/tests`, `aw-server/tests`, …), jest for web UI, `cargo test` for Rust, `zod`-validated Node tests for the dashboard server.

See `GETTING_STARTED.md` for full local setup steps.

---

*This summary was generated by analyzing the repository source: models, datastores, servers (Python + Rust), watchers, web UIs, aw-qt, enterprise-agent, and the activitywatch-dashboard (server + client).*
