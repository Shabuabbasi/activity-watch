# Sterlings Works — Employee agent (Mac + Windows)

Ship ActivityWatch to employees so each machine forwards activity to your live
dashboard ingest endpoint.

## Important

| Package | How to build |
|---------|----------------|
| **macOS** `.dmg` / `.zip` | On a Mac (`build-mac.sh` / `make-dmg-from-zip.sh`) — **already built** in `dist/` |
| **Windows** `sterlingsworks-agent-setup.exe` | On a **Windows PC**, or via **GitHub Actions** (recommended from a Mac) |

You cannot compile the Windows `.exe` on macOS locally. Use the workflow below.

## Ingest URL

There is no built-in default — you must supply your HTTPS ingest URL every time
you build or configure the agent, e.g.:

```text
https://your-domain.example.com/api/events/ingest
```

## Host installer on the dashboard server (avoids GitHub artifact quota)

If Actions fails with **Artifact storage quota has been hit**, serve the `.exe`
from your live server instead. Safe step-by-step (does not touch other PM2 apps):

→ **[HOST-WINDOWS-INSTALLER.md](./HOST-WINDOWS-INSTALLER.md)**

## Windows desktop app (recommended: GitHub Actions)

From your Mac (or any machine with `gh` / the GitHub website):

1. Push this branch to GitHub (if not already).
2. Open **Actions** → **Enterprise Windows Agent** → **Run workflow**.
3. Enter `backend_url` — required, must be your `https://` ingest URL (the build fails if missing or not HTTPS).
4. Wait for the job (~20–40 min on `windows-latest`).
5. Download the artifact **`sterlingsworks-windows-agent`**.

Inside you get:

```text
sterlingsworks-agent-setup.exe   ← give this to Windows employees
activitywatch-*-windows-*.zip    ← portable fallback
```

CLI alternative:

```bash
gh workflow run "Enterprise Windows Agent" \
  -f backend_url=https://your-domain.example.com/api/events/ingest
# later:
gh run download --name sterlingsworks-windows-agent
```

The installer:

- Installs under `%LOCALAPPDATA%\SterlingsWorksAgent`
- Creates Start Menu / optional desktop + startup shortcuts
- Writes `%APPDATA%\activitywatch\aw-server\aw-server.toml` with your `backend_url`
- Writes `%APPDATA%\SterlingsWorks\idle-agent.json` with the dashboard API URL
- Bundles and auto-starts `sterlings-idle-agent.exe` for the Activity Check popup
- Launches the tray agent (`aw-qt.exe`) and Activity Check agent

If the dashboard server sets `AGENT_TOKEN`, add a repository Actions secret named
`AGENT_TOKEN` before building. The workflow writes it into the employee agent config.

Silent install for IT:

```text
sterlingsworks-agent-setup.exe /SILENT
```

### Build on a Windows PC (optional)

Prerequisites: Python 3.11–3.13, Git for Windows, Inno Setup 6 (`choco install innosetup`).

```powershell
cd C:\path\to\activity-watch
.\scripts\enterprise\build-windows.ps1
# or with custom URL:
.\scripts\enterprise\build-windows.ps1 -BackendUrl "https://YOUR_DOMAIN/api/events/ingest"
# and, when the server requires AGENT_TOKEN:
.\scripts\enterprise\build-windows.ps1 -BackendUrl "https://YOUR_DOMAIN/api/events/ingest" -AgentToken "YOUR_TOKEN"
```

Output: `dist\sterlingsworks-agent-setup.exe`

## macOS desktop app

> **⚠️ These builds are not Apple-signed/notarized.** The `xattr -dr
> com.apple.quarantine` steps below remove macOS's Gatekeeper quarantine flag,
> which is what lets an unsigned app run at all — it also means Gatekeeper's
> tamper/malware check on this specific binary is skipped. That's an
> acceptable trade-off for a quick internal test build, but for real employee
> rollout the correct fix is to sign with an Apple Developer ID Application
> certificate and notarize with `notarytool` (requires a paid Apple Developer
> Program membership) so employees never need to run an `xattr` workaround at
> all. None of the scripts in this folder do that today; if/when you have a
> Developer ID cert, add `codesign --sign "Developer ID Application: ..."`
> after `make-dmg-from-zip.sh` builds the `.app` and before packaging the DMG,
> then `xcrun notarytool submit` + `xcrun stapler staple` on the result.

### A) Run now (portable — no `.app` needed)

If the DMG `.app` crashes, use the zip / folder:

```bash
cd /path/to/activity-watch/dist
# unzip if needed:
# unzip activitywatch-*-macos-*.zip
cd activitywatch
xattr -dr com.apple.quarantine .
./aw-qt
```

Then configure ingest:

```bash
./scripts/enterprise/postinstall-mac.sh
```

Allow **Accessibility** under System Settings → Privacy & Security.

### B2) Sterlings Watch DMG (branded — recommended for employees)

Produces **`dist/SterlingsWatch.dmg`** only. Does **not** overwrite `ActivityWatch.dmg`.

- Finder name: **Sterlings Watch**
- One menu-bar icon (logo) with Sign in / Sign out / Open Dashboard / Quit
- Classic AW tray icon hidden

```bash
cd /path/to/activity-watch
chmod +x scripts/enterprise/make-sterlings-watch-dmg.sh
# Needs dist/activitywatch from a prior package build:
SKIP_DMG=1 ./scripts/enterprise/build-mac.sh   # if zip not built yet
# After changing aw-qt/trayicon.py, rebuild the tray binary so the AW icon hides:
#   source .venv/bin/activate && REBUILD_AW_QT=1 ./scripts/enterprise/make-sterlings-watch-dmg.sh
./scripts/enterprise/make-sterlings-watch-dmg.sh
```

Install test:

```bash
open dist/SterlingsWatch.dmg
# double-click Setup Sterlings Watch.command
```

### B) Rebuild enterprise DMG (fixed wrapper — classic ActivityWatch)

Puts `aw-qt` in `Contents/MacOS/` (real bundle executable, not a bash launcher).
Still produces **`ActivityWatch.dmg`** (unchanged path).

```bash
cd /path/to/activity-watch
chmod +x scripts/enterprise/build-mac.sh scripts/enterprise/make-dmg-from-zip.sh
# If you already have dist/activitywatch, skip rebuild:
# SKIP_DMG=1 ./scripts/enterprise/build-mac.sh
./scripts/enterprise/make-dmg-from-zip.sh
```

Install test:

```bash
rm -rf /Applications/ActivityWatch.app
cp -R dist/ActivityWatch.app /Applications/
xattr -dr com.apple.quarantine /Applications/ActivityWatch.app
open /Applications/ActivityWatch.app
```

**Do not run from the DMG window** — always drag to Applications first.

### C) Official PyInstaller `.app` (full BUNDLE)

Same path official ActivityWatch releases use (`aw.spec`). Can hang on some Macs (pynput); if it does, use B.

```bash
cd /path/to/activity-watch
source .venv/bin/activate   # after build-mac.sh / make build + make package
make dist/ActivityWatch.app
make dist/ActivityWatch.dmg
```

Artifacts: `dist/ActivityWatch.app`, `dist/ActivityWatch.dmg`.

Employees: open DMG → drag to Applications → run `postinstall-mac.sh` if config was not baked in.

## After install

| OS | Config path |
|----|-------------|
| macOS | `~/Library/Application Support/activitywatch/aw-server/aw-server.toml` |
| Windows | `%APPDATA%\activitywatch\aw-server\aw-server.toml` (written by setup.exe) |

Windows Activity Check config and log are under `%APPDATA%\SterlingsWorks\`
(`idle-agent.json` and `idle-agent.log`).

Manual reconfigure:

```bash
# macOS
./scripts/enterprise/postinstall-mac.sh

# Windows
.\scripts\enterprise\postinstall-windows.ps1
```

## Employee flow

1. Install **ActivityWatch.dmg** (Mac) or **sterlingsworks-agent-setup.exe** (Windows).
2. **Mac (one package):** open the DMG → double-click **Setup SterlingsWorks.command**  
   (copies the app, sets `backend_url`, and installs the Activity Check popup agent).
3. **Windows (one package):** run `sterlingsworks-agent-setup.exe`; it installs and
   starts both ActivityWatch and the Activity Check popup agent.
4. Or Mac manual: drag app to Applications, then run
   `/Applications/ActivityWatch.app/Contents/Resources/enterprise/postinstall-mac.sh`
5. macOS: allow **Accessibility** (and Screen Recording if asked).
6. Admin dashboard → **Devices** → assign hostname to employee.
7. Popup logs: Mac `~/Library/Logs/sterlings-idle-agent.log`; Windows
   `%APPDATA%\SterlingsWorks\idle-agent.log`.

## Files in this folder

| File | Purpose |
|------|---------|
| `build-mac.sh` | Build Mac zip |
| `make-dmg-from-zip.sh` | Wrap zip folder into ActivityWatch `.app` + `.dmg` (classic) |
| `make-sterlings-watch-dmg.sh` | Branded **Sterlings Watch** `.app` + `.dmg` (logo menu, Quit, hidden AW tray) |
| `build-windows.ps1` | Build Windows zip + `sterlingsworks-agent-setup.exe` |
| `sterlingsworks-setup.iss` | Inno Setup script (branded Windows installer) |
| `postinstall-mac.sh` | Configure Mac ingest URL **and** install popup agent |
| `postinstall-windows.ps1` | Configure Windows ingest URL |

Workflow: `.github/workflows/enterprise-windows.yml`

## Verify

```bash
curl -s -X POST https://your-domain.example.com/api/events/ingest \
  -H "Content-Type: application/json" \
  -d '{"source":"activitywatch","bucket_id":"aw-watcher-window_test-host","event":{"timestamp":"2026-07-22T10:00:00.000Z","duration":1,"data":{"app":"Test"}}}'
```

Expect HTTP `201`.
