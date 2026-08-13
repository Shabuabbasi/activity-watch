# Sterlings Works idle agent

A small cross-platform desktop agent that turns local ActivityWatch data into an
authoritative idle/attendance state on the enterprise dashboard, and shows the
**Activity Check** popup when the backend asks for one.

The backend REST contract is fixed. This agent is a pure client: it never writes to
aw-server and never changes ActivityWatch configuration.

- Package: `sterlings_idle_agent`
- Entry point: `python3 -m sterlings_idle_agent`
- Runtime dependencies: none (Python 3.9+ standard library only)

## Why Python and the standard library

The agent must run unattended on every employee machine, so the install surface has
to be as close to zero as possible.

- macOS 12 and later ship a usable `python3` (3.9). Windows and most Linux desktops
  either ship Python or already have it for ActivityWatch itself.
- No `pip install` step means no virtualenv, no wheel build, no code-signing of a
  bundled interpreter, and no dependency CVE treadmill on thousands of laptops.
- Everything needed is already in the stdlib: `urllib.request` for HTTP,
  `subprocess` for native dialogs, `threading` for non-blocking popups, `fcntl` for
  the single-instance lock, `logging` for structured output, `json` for the config
  file and the offline queue.
- Native dialogs come from the OS itself (`osascript`, PowerShell/WinForms,
  `zenity`), so there is no GUI toolkit to ship and no extra permission prompt
  beyond what the OS already asks for.

## How it works

The agent starts **resident and unauthenticated**: the menu-bar icon and heartbeat
loop come up immediately, and authentication happens in the background rather than
blocking startup on a network round trip. Concretely, on startup (and whenever
re-authentication is needed later):

1. Load tokens from the macOS Keychain (or a locked file fallback).
2. If the access token is valid, continue silently — no window, no delay.
3. If not, try the refresh token against `POST /api/agent/refresh`, again silently.
4. If refresh fails, show a **Sign In** window (`POST /api/agent/login`). It paints
   immediately with no network dependency; any signup-policy lookup it needs
   happens asynchronously after it is already on screen (see
   [`macos_login_window.swift`](macos_login_window.swift)).
5. Login auto-binds `deviceId` + hostname to the employee and writes
   `forwarder-identity.json` so `aw-server`'s forwarder can attach
   `employeeId` / `deviceId` / `sessionId` + a Bearer token to every upload.
   Logout clears that file; the forwarder then stops uploading (and discards any
   durable backlog) until someone signs in again.

No admin “assign device” step is required.

Heartbeats are only sent once step 5 has produced a session — never before, and
never merely because a login window happens to be open. See
[Authentication and the Sign In window](#authentication-and-the-sign-in-window)
below for what happens when an employee dismisses that window.

Every heartbeat (default 10 seconds, but the API decides via
`policy.heartbeatSeconds`) the agent does one cycle:

1. **Read local signals** from aw-server over its read-only REST API
   (`http://localhost:5600`):
   - Buckets are discovered from `GET /api/0/buckets/`. The AFK, window and web
     buckets with the most recent `last_updated` win, and the **device hostname is
     taken from the bucket metadata** (`hostname`, or the `{client}_{hostname}`
     bucket id) because the backend keys devices on exactly that string.
   - Last input comes from the newest AFK event: for `not-afk` it is
     `timestamp + duration` (the active period is still growing), for `afk` it is
     `timestamp` (the moment input stopped).
   - Foreground `app`/`title` come from the window bucket. A browser `url` is only
     used when the web event is less than five minutes old.
   - If aw-server is unreachable the agent logs a warning, keeps running, and falls
     back to the macOS `ioreg -c IOHIDSystem` `HIDIdleTime` counter. If no idle
     source is available at all it reports no `lastInputAt` and lets the server
     decide.
2. **Drain the offline queue** of user decisions that could not be delivered
   earlier.
3. **`POST /api/idle/state`** with `hostname`, `lastInputAt` (UTC, RFC 3339 with a
   `Z` offset), `idleSeconds`, `foreground` and `agentVersion`. The response is the
   authoritative `ActivityView`.
4. **Act on the view**:
   - If it contains a popup with a `nonce` the agent has not handled yet, show the
     native modal and start the countdown the server supplied. Popups are driven
     *only* by the presence of a new nonce, which is why returning from idle on your
     own never produces a dialog: the server simply stops sending one.
   - `Continue Working` -> `POST /api/idle/continue`
   - `Start Break` -> `POST /api/breaks/start` (`reason: popup_break`)
   - No answer before the countdown ends -> the dialog closes itself ->
     `POST /api/idle/confirm`
   - A resolved nonce is remembered, so a late or duplicated directive for the same
     nonce is ignored and a popup is never shown twice.
   - While the state is `break` the agent offers a non-blocking `Resume Work`
     dialog once per break session and posts `POST /api/breaks/resume` when it is
     clicked. Input activity never ends a break. If the dialog is dismissed the
     offer is repeated at most every five minutes.

The dialog always runs on a worker thread, so the heartbeat loop keeps reporting
while a popup is on screen. The server enforces the same countdown independently,
so a lost reply degrades into the server's own decision rather than a wrong state.

### Authentication and the Sign In window

Authentication is deliberately decoupled from "is the agent allowed to run":
dismissing the Sign In window is a normal, non-fatal outcome, never treated the
same as a crash or a broken install.

- **Closing the Sign In window is not an error.** If the employee closes it
  (Cmd+W, the traffic-light close button, Cmd+Q, etc.) the agent moves to a
  `DECLINED` state and keeps running — it does not exit, so nothing about
  `launchd`'s `KeepAlive` restart policy is triggered, and the popup does not
  come back a few seconds later. Heartbeats stay suspended (no activity is ever
  attributed without a real session) until the employee signs in.
- **The macOS menu-bar icon (`SW`) is always present**, from the moment the agent
  starts, whether or not anyone has signed in yet. When unauthenticated it shows
  "Not signed in" plus an enabled **Sign in…** item; clicking it reopens the Sign
  In window on demand. This is the manual way back in after a decline, and it
  always works immediately — it never waits on any cooldown.
- **A small persisted cooldown (`reauthDeclineCooldownSeconds`, default 8 hours)
  is a safety net, not the primary mechanism.** It only matters across a process
  restart (reboot, crash, `launchctl kickstart`): a fresh process would otherwise
  have no memory of yesterday's decline and would auto-prompt again on
  `RunAtLoad`. It is consulted only for *automatic* prompts (agent startup, or a
  heartbeat getting `401` because a token was revoked) — never for the manual
  **Sign in…** menu click, which always bypasses it.
- **A genuinely broken install is still treated as a real failure.** If no login
  UI backend can be presented at all (missing/broken Swift helper *and* no Tk
  *and*, on non-macOS platforms, no fallback) the agent still logs an error and
  exits non-zero, so `KeepAlive` restarts and retries as it always has. This is
  the one case that is not "the employee said not now" — it's an environment
  problem.

### Resilience

- User decisions are queued to `decision-queue.jsonl` and retried with exponential
  backoff plus jitter. The queue survives restarts, is capped by entry count and
  file size, and entries older than one hour are dropped because the server has
  already resolved them.
- HTTP failures are handled explicitly: `404` means the hostname is not a known
  device yet (an admin must assign it), `401` means the agent token is wrong, `429`
  means back off, `5xx`/network errors back off and queue. A stale-nonce reply that
  the server answers with `"ignored": true` counts as success.
- All network calls have timeouts, no exception escapes the loop, and an exclusive
  lock file prevents a second instance from double-popping.
- `SIGINT`/`SIGTERM` close any open dialog and exit cleanly with status 0.

## macOS: install, run, uninstall

Requirements: macOS 12 or later, ActivityWatch running locally, `python3` on `PATH`.

### Run in the foreground (testing)

```bash
cd activity-watch/enterprise-agent

# One heartbeat and exit; prints what it detected.
./run-agent.sh --once --api-url http://localhost:4000 --log-level DEBUG

# Full loop in the foreground; Ctrl-C to stop.
./run-agent.sh --api-url http://localhost:4000 --log-level DEBUG
```

Equivalent without the wrapper script:

```bash
cd activity-watch/enterprise-agent
python3 -m sterlings_idle_agent --api-url http://localhost:4000 --log-level DEBUG
```

### Install as a login item

```bash
cd activity-watch/enterprise-agent
./install-macos.sh --api-url https://api-activity.example.com --agent-token "$AGENT_TOKEN"

tail -f ~/Library/Logs/sterlings-idle-agent.log
```

This writes `~/Library/Application Support/SterlingsWorks/idle-agent.json` (mode
0600), generates `~/Library/LaunchAgents/com.sterlingsworks.idleagent.plist` from
the template, and loads it. `RunAtLoad` starts the agent at login and
`KeepAlive`/`SuccessfulExit=false` restarts it if it ever crashes.

Useful follow-ups:

```bash
# Restart after editing the config file.
launchctl kickstart -k "gui/$(id -u)/com.sterlingsworks.idleagent"

# Is it loaded?
launchctl print "gui/$(id -u)/com.sterlingsworks.idleagent" | head -n 20
```

### Uninstall

```bash
cd activity-watch/enterprise-agent
./uninstall-macos.sh           # unload and remove the LaunchAgent
./uninstall-macos.sh --purge   # also remove config, queue and log
```

## Configuration

Precedence, lowest to highest: built-in defaults, config file, environment, CLI
flags.

Config file (macOS): `~/Library/Application Support/SterlingsWorks/idle-agent.json`
(Windows: `%APPDATA%\SterlingsWorks\idle-agent.json`; Linux:
`$XDG_CONFIG_HOME/sterlingsworks/idle-agent.json`).

```json
{
  "apiUrl": "https://api-activity.example.com",
  "agentToken": "shared-secret-or-omit-entirely",
  "awUrl": "http://localhost:5600",
  "hostname": null,
  "intervalSeconds": null,
  "logLevel": "INFO",
  "popupEnabled": true,
  "apiTimeoutSeconds": 10,
  "awTimeoutSeconds": 4,
  "queueMaxEntries": 200,
  "queueMaxAgeSeconds": 3600,
  "queueMaxBytes": 262144,
  "resumeReofferSeconds": 300,
  "reauthDeclineCooldownSeconds": 28800
}
```

| Key | Meaning |
| --- | --- |
| `apiUrl` | Enterprise API base URL (default `http://localhost:4000`) |
| `agentToken` | Sent as `X-Agent-Token`. Omit the key entirely when the deployment has no shared secret; the header is then never sent. |
| `awUrl` | Local aw-server base URL |
| `hostname` | Force a device hostname instead of reading it from ActivityWatch |
| `intervalSeconds` | Force a heartbeat interval instead of following `policy.heartbeatSeconds` |
| `popupEnabled` | Local kill switch for dialogs; the server policy still applies |
| `resumeReofferSeconds` | Minimum gap before re-offering `Resume Work` after a dismissal |
| `reauthDeclineCooldownSeconds` | Minimum time (default 8h) before an *automatic* Sign In re-prompt after the employee closed the window, surviving a process restart. Manual **Sign in…** from the menu bar always bypasses this. `0` disables the cooldown. |

Environment overrides: `STERLINGS_API_URL`, `STERLINGS_AGENT_TOKEN`,
`STERLINGS_AW_URL`, `STERLINGS_HOSTNAME`, `STERLINGS_LOG_LEVEL`.

CLI flags: `--api-url`, `--agent-token`, `--aw-url`, `--hostname`, `--interval`,
`--log-level`, `--once`, `--config`, `--version`. Prefer the config file or the
environment for the token, since command lines are visible to other processes.

Runtime state lives next to the config file: `idle-agent.lock` (single-instance
guard), `decision-queue.jsonl` (offline queue), `agent-state.json` (cached
ActivityWatch hostname).

## Troubleshooting

Logs go to stderr with timestamps. Under the macOS LaunchAgent they land in
`~/Library/Logs/sterlings-idle-agent.log`. The windowless Windows executable writes
`%APPDATA%\SterlingsWorks\idle-agent.log`.

| Symptom | Cause and fix |
| --- | --- |
| `HTTP 404 ... Unknown device hostname` | The hostname has not been assigned to an employee yet. Open Admin -> Devices on the dashboard and assign it. The agent keeps retrying with backoff. |
| `HTTP 401 ... Invalid agent token` | `agentToken` does not match `AGENT_TOKEN` on the server, or is set when the server has none. Fix the config and `launchctl kickstart -k`. |
| `ActivityWatch at http://localhost:5600 is unreachable` | aw-server is not running. The agent keeps heartbeating using `HIDIdleTime`, but the hostname may fall back to the system hostname, which the backend might not recognise. Start ActivityWatch. |
| Hostname looks wrong on the dashboard | The backend keys devices on the ActivityWatch hostname (for example `MacBook-Pro-2.local`), not on `hostname(1)`. Check `curl -s http://localhost:5600/api/0/buckets/`; override with `--hostname` only if you know the device record. |
| No popup ever appears | Check `policy.popupEnabled` on the server and `popupEnabled` in the config file. Confirm `osascript` works: `osascript -e 'display dialog "hi" buttons {"OK"} giving up after 2'`. |
| `Refusing to start: another instance holds ...` | The LaunchAgent is already running. Stop it (`launchctl bootout "gui/$(id -u)/com.sterlingsworks.idleagent"`) before running in the foreground, or just use `--once`, which degrades to a dialog-free report in that case. |
| Decisions look delayed | They are queued. `Queued <kind> for retry` lines show the pending count; delivery resumes with backoff once the API is reachable. |
| Sign In window closed, but nothing happens | Expected: the agent stays running unauthenticated (`DECLINED`), heartbeats stay off, and the `SW` menu-bar icon shows **Sign in…** to re-open it whenever the employee is ready. It will not auto-reopen on its own until `reauthDeclineCooldownSeconds` elapses (default 8h) — click **Sign in…** to bypass that immediately. |
| Menu-bar `SW` icon never appears at all | Rebuild/reinstall so `bin/macos-status-menu` exists (`install-macos.sh` compiles it from `macos_status_menu.swift`); check the log for `Status menu helper unavailable`. Without it, the only way back in after a decline is the persisted cooldown auto-prompting eventually. |

Verify the ActivityWatch side by hand:

```bash
curl -s http://localhost:5600/api/0/buckets/
curl -s "http://localhost:5600/api/0/buckets/aw-watcher-afk_$(hostname)/events?limit=1"
```

## Windows and Linux notes

The agent selects its `DialogBackend` from `sys.platform`. macOS uses its native
dialog path; the enterprise Windows installer bundles a windowless executable and
starts it at login.

- **Windows**: the dialog is a `System.Windows.Forms` form driven by PowerShell
  (`-EncodedCommand`, so no quoting hazards) with a live countdown label and the
  server-supplied button labels. Config lives in
  `%APPDATA%\SterlingsWorks\idle-agent.json`; the single-instance lock uses
  `msvcrt.locking`. `sterlingsworks-agent-setup.exe` installs
  `sterlings-idle-agent.exe`, creates its `shell:startup` shortcut, and launches it.
  There is no HIDIdleTime equivalent wired up, so if aw-server is down the agent
  reports no `lastInputAt` and the server decides. Session tokens are stored in
  Windows Credential Manager (`win32ctypes.pywin32.win32cred`, from the
  `pywin32-ctypes` dependency already used for the PyInstaller build — see
  `secure_store.py`), not in a plaintext file.
- **Linux**: `zenity --question` with `--timeout` is used when available, otherwise
  `kdialog --yesno` with the countdown enforced by the agent. Non-default choices
  are passed as `--extra-button` so a real button click stays distinguishable from
  a window-manager close, which means zenity also renders its own Cancel button as
  the dismiss path. Config lives in
  `$XDG_CONFIG_HOME/sterlingsworks/idle-agent.json`. Install it as a systemd user
  unit (`systemctl --user enable --now`) or an XDG autostart entry. As on Windows,
  there is no OS-level idle fallback. Session tokens use the desktop Secret
  Service (login keyring) via the optional `secretstorage` package when one is
  reachable. **Known limitation**: there is no Linux installer yet, and Secret
  Service needs a running D-Bus session plus an unlocked keyring daemon
  (gnome-keyring, kwallet, ...), which isn't guaranteed on every host — when
  `secretstorage` isn't installed or the keyring isn't reachable, the agent logs
  a warning once and falls back to a 0600 file under the state dir instead of
  refusing to run. Only session tokens are ever stored there, never the
  employee's password.

## Logging

`configure_logging()` in `__main__.py` sets the log destination:

- **Windows**: writes directly to `%APPDATA%\SterlingsWorks\idle-agent.log` via a
  `RotatingFileHandler` (5MB x 4 files), since a windowless `pythonw`-style
  process has no `stderr` to write to. This bounds disk usage on a login item
  that otherwise runs indefinitely.
- **macOS / Linux**: logs to `stderr`, uninterpreted by Python — on macOS, the
  LaunchAgent's `StandardOutPath`/`StandardErrorPath` (both `@LOG_PATH@`,
  `~/Library/Logs/sterlings-idle-agent.log` by default) append that stream to a
  plain file with no rotation, since that redirection is done by `launchd`
  outside the Python process. **Known limitation**: this file is not yet
  bounded the way the Windows log is. In practice this grows slowly (one line
  per heartbeat/popup/auth event, not per activity sample), but on a
  long-lived install it should be rotated externally if disk space is a
  concern — e.g. a per-user `newsyslog.conf` entry, or periodically truncating
  it during a re-install.

## Layout

```
enterprise-agent/
├── README.md
├── run-agent.sh                        # foreground launcher for a checkout
├── install-macos.sh                    # writes config, installs and loads the LaunchAgent
├── uninstall-macos.sh                  # unloads and removes the LaunchAgent
├── com.sterlingsworks.idleagent.plist  # LaunchAgent template with @PLACEHOLDER@ tokens
├── macos_login_window.swift            # native Sign In / Register window
├── macos_status_menu.swift             # native menu-bar item: Sign in / Sign out
├── macos_countdown_alert.swift         # native Activity Check / break dialogs
└── sterlings_idle_agent/
    ├── __init__.py       # version
    ├── __main__.py       # argparse CLI and logging setup
    ├── config.py         # defaults, config file, env and CLI precedence
    ├── awatch.py         # read-only aw-server client + macOS HIDIdleTime fallback
    ├── api.py            # enterprise API client, backoff, persistent decision queue
    ├── auth_session.py   # login/refresh/logout; try_silent_session + interactive_login
    ├── login_ui.py        # dispatches to the native/Tk/osascript Sign In renderers
    ├── session_control.py # logout-request / signin-request flags, decline cooldown
    ├── status_menu.py     # starts/stops the macOS menu-bar helper process
    ├── secure_store.py    # Keychain / Credential Manager / Secret Service token storage
    ├── popup.py           # per-platform native dialog backends and PopupResult
    └── runner.py          # heartbeat loop, auth state machine, popup lifecycle by nonce
```
