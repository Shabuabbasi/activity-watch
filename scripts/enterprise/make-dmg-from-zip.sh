#!/usr/bin/env bash
# Wrap dist/activitywatch (from `make package`) into a real ActivityWatch.app + DMG.
#
# PyInstaller macOS .app bootloader loads shared libs from Contents/Frameworks/
# when the executable is in Contents/MacOS/. Layout:
#   Contents/MacOS/aw-qt          ← only the executable
#   Contents/Frameworks/*         ← Python, Qt, watchers, base_library.zip, …
#   Contents/Resources/enterprise-agent/  ← Activity Check popup agent
#   Contents/Resources/enterprise/        ← postinstall helper
#
# Prerequisites: run `SKIP_DMG=1 ./scripts/enterprise/build-mac.sh` first
# Usage:
#   ./scripts/enterprise/make-dmg-from-zip.sh

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

SRC="$ROOT/dist/activitywatch"
AW_QT_SRC="$ROOT/aw-qt/dist/aw-qt"
APP="$ROOT/dist/ActivityWatch.app"
DMG="$ROOT/dist/ActivityWatch.dmg"
ICON="$ROOT/aw-qt/media/logo/logo.icns"
AGENT_SRC="$ROOT/enterprise-agent"
POSTINSTALL_SRC="$ROOT/scripts/enterprise/postinstall-mac.sh"

if [[ ! -d "$SRC" ]]; then
  echo "ERROR: $SRC not found. Run build-mac.sh / make package first."
  exit 1
fi

if [[ ! -x "$AW_QT_SRC/aw-qt" ]]; then
  echo "==> Building standalone aw-qt (merged dist/activitywatch/aw-qt crashes on macOS)"
  make --directory=aw-qt package
fi

if [[ ! -x "$AW_QT_SRC/aw-qt" ]]; then
  echo "ERROR: $AW_QT_SRC/aw-qt missing — run: make --directory=aw-qt package"
  exit 1
fi

if [[ ! -x "$SRC/aw-server/aw-server" ]]; then
  echo "ERROR: $SRC/aw-server/aw-server missing — package looks incomplete."
  exit 1
fi

if [[ ! -d "$AGENT_SRC/sterlings_idle_agent" ]]; then
  echo "ERROR: $AGENT_SRC missing — cannot bundle Activity Check popup agent."
  exit 1
fi

if [[ ! -f "$POSTINSTALL_SRC" ]]; then
  echo "ERROR: $POSTINSTALL_SRC missing."
  exit 1
fi

echo "==> Building $APP (standalone aw-qt tray + bundled aw-server/watchers)"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Frameworks/aw-qt-app" "$APP/Contents/Resources"

# Watchers + server from the merged package; tray from standalone aw-qt build.
rsync -a --delete "$AW_QT_SRC/" "$APP/Contents/Frameworks/aw-qt-app/"
chmod +x "$APP/Contents/Frameworks/aw-qt-app/aw-qt"
for mod in aw-server aw-watcher-afk aw-watcher-window aw-watcher-input; do
  if [[ -d "$SRC/$mod" ]]; then
    rsync -a --delete "$SRC/$mod/" "$APP/Contents/Frameworks/$mod/"
    ln -sfn "../$mod" "$APP/Contents/Frameworks/aw-qt-app/$mod"
  fi
done

# Finder launches MacOS/aw-qt; run the standalone tray binary from aw-qt-app/.
cat > "$APP/Contents/MacOS/aw-qt" <<'LAUNCHER'
#!/bin/bash
set -euo pipefail
APP_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$APP_ROOT/Frameworks/aw-qt-app"
exec "$APP_ROOT/Frameworks/aw-qt-app/aw-qt" "$@"
LAUNCHER
chmod +x "$APP/Contents/MacOS/aw-qt"

if [[ -f "$ICON" ]]; then
  cp "$ICON" "$APP/Contents/Resources/logo.icns"
fi

echo "==> Prebuilding Swift menu helpers (required for SW Sign out menu)"
mkdir -p "$AGENT_SRC/bin"
if ! command -v swiftc >/dev/null 2>&1; then
  echo "ERROR: swiftc required to build macos-status-menu / login helpers into the DMG."
  exit 1
fi
for pair in \
  "macos_countdown_alert.swift:macos-countdown-alert" \
  "macos_login_window.swift:macos-login-window" \
  "macos_status_menu.swift:macos-status-menu"; do
  src="${pair%%:*}"
  out="${pair##*:}"
  if [[ ! -f "$AGENT_SRC/$src" ]]; then
    echo "ERROR: missing $AGENT_SRC/$src"
    exit 1
  fi
  echo "  building $out"
  swiftc -O -o "$AGENT_SRC/bin/$out" "$AGENT_SRC/$src" \
    -framework AppKit -framework Foundation
  chmod +x "$AGENT_SRC/bin/$out"
done

echo "==> Bundling Activity Check agent into Resources/enterprise-agent"
mkdir -p "$APP/Contents/Resources/enterprise"
rsync -a --delete \
  --exclude '__pycache__' \
  --exclude '*.pyc' \
  --exclude '.DS_Store' \
  "$AGENT_SRC/" "$APP/Contents/Resources/enterprise-agent/"
chmod +x "$APP/Contents/Resources/enterprise-agent/install-macos.sh" \
  "$APP/Contents/Resources/enterprise-agent/uninstall-macos.sh" \
  "$APP/Contents/Resources/enterprise-agent/run-agent.sh" || true
for helper in macos-countdown-alert macos-login-window macos-status-menu; do
  if [[ -f "$APP/Contents/Resources/enterprise-agent/bin/$helper" ]]; then
    chmod +x "$APP/Contents/Resources/enterprise-agent/bin/$helper"
  fi
done

cp "$POSTINSTALL_SRC" "$APP/Contents/Resources/enterprise/postinstall-mac.sh"
chmod +x "$APP/Contents/Resources/enterprise/postinstall-mac.sh"
for plist in com.sterlingsworks.activitywatch.server.plist \
  com.sterlingsworks.activitywatch.afk.plist \
  com.sterlingsworks.activitywatch.window.plist \
  com.sterlingsworks.activitywatch.qt.plist; do
  cp "$ROOT/scripts/enterprise/$plist" "$APP/Contents/Resources/enterprise/$plist"
done

cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key>
  <string>ActivityWatch</string>
  <key>CFBundleDisplayName</key>
  <string>ActivityWatch</string>
  <key>CFBundleIdentifier</key>
  <string>net.activitywatch.ActivityWatch</string>
  <key>CFBundleVersion</key>
  <string>0.14.0</string>
  <key>CFBundleShortVersionString</key>
  <string>0.14.0</string>
  <key>CFBundleExecutable</key>
  <string>aw-qt</string>
  <key>CFBundleIconFile</key>
  <string>logo</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>LSMinimumSystemVersion</key>
  <string>10.15</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSPrincipalClass</key>
  <string>NSApplication</string>
  <key>NSAppleEventsUsageDescription</key>
  <string>ActivityWatch needs Apple Events to track the active window.</string>
</dict>
</plist>
PLIST

# Sanity checks — incomplete copies previously caused silent crashes.
test -x "$APP/Contents/Frameworks/aw-qt-app/aw-qt" || { echo "ERROR: aw-qt-app/aw-qt missing"; exit 1; }
test -x "$APP/Contents/Frameworks/aw-server/aw-server" || { echo "ERROR: Frameworks/aw-server missing"; exit 1; }
test -x "$APP/Contents/MacOS/aw-qt" || { echo "ERROR: MacOS launcher missing"; exit 1; }
test -d "$APP/Contents/Frameworks/aw-server" || { echo "ERROR: Frameworks/aw-server missing"; exit 1; }
test -d "$APP/Contents/Resources/enterprise-agent/sterlings_idle_agent" \
  || { echo "ERROR: bundled enterprise-agent missing"; exit 1; }
test -x "$APP/Contents/Resources/enterprise/postinstall-mac.sh" \
  || { echo "ERROR: bundled postinstall missing"; exit 1; }
test -x "$APP/Contents/Resources/enterprise-agent/bin/macos-login-window" \
  || { echo "ERROR: bundled macos-login-window missing"; exit 1; }
test -x "$APP/Contents/Resources/enterprise-agent/bin/macos-status-menu" \
  || { echo "ERROR: bundled macos-status-menu missing (SW Sign out menu will not appear)"; exit 1; }
test -f "$APP/Contents/Resources/enterprise/com.sterlingsworks.activitywatch.qt.plist" \
  || { echo "ERROR: AW login LaunchAgent template missing"; exit 1; }
test -f "$APP/Contents/Resources/enterprise-agent/assets/sterlings-logo.png" \
  || echo "warning: login window logo missing; a plain mark will be drawn instead" >&2

echo "==> Creating $DMG"
rm -f "$DMG"
STAGE="$ROOT/dist/dmg-stage"
rm -rf "$STAGE"
mkdir -p "$STAGE"
cp -R "$APP" "$STAGE/ActivityWatch.app"
ln -s /Applications "$STAGE/Applications"

# Double-click helper: copy app to /Applications, configure ingest + popup agent.
cat > "$STAGE/Setup SterlingsWorks.command" <<'EOF'
#!/bin/bash
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
APP_SRC="$HERE/ActivityWatch.app"
APP_DST="/Applications/ActivityWatch.app"
DEFAULT_URL="https://api-activity.sterlingstech.com/api/events/ingest"
BACKEND_URL="${1:-${BACKEND_URL:-$DEFAULT_URL}}"

echo "Sterlings Works — Mac setup"
echo

if [[ ! -d "$APP_SRC" ]]; then
  echo "ERROR: ActivityWatch.app not found next to this Setup script."
  read -r -p "Press Enter to close…" _
  exit 1
fi

echo "==> Installing ActivityWatch.app to /Applications"
rm -rf "$APP_DST"
cp -R "$APP_SRC" "$APP_DST"
xattr -cr "$APP_DST" 2>/dev/null || true

POSTINSTALL="$APP_DST/Contents/Resources/enterprise/postinstall-mac.sh"
if [[ ! -x "$POSTINSTALL" ]]; then
  echo "ERROR: bundled postinstall missing at $POSTINSTALL"
  read -r -p "Press Enter to close…" _
  exit 1
fi

echo "==> Configuring backend + Activity Check popup"
"$POSTINSTALL" "$BACKEND_URL"

echo
echo "Done."
echo "  1. Open /Applications/ActivityWatch.app (right-click → Open if blocked)."
echo "  2. Allow Accessibility under System Settings → Privacy & Security."
echo "  3. Sign in with your work email when the Activity Check agent prompts you."
echo "     That automatically binds this Mac to your account (no admin step)."
echo
read -r -p "Press Enter to close…" _
EOF
chmod +x "$STAGE/Setup SterlingsWorks.command"

cat > "$STAGE/README.txt" <<'EOF'
Sterlings Works — ActivityWatch + Activity Check (macOS)

IMPORTANT (Gatekeeper / "damaged" / unidentified developer)
----------------------------------------------------------
This build is not Apple-notarized yet. After download, macOS may say
ActivityWatch is "damaged" or block Setup SterlingsWorks.command.
That is quarantine — not a real corrupt file. Fix with Terminal:

  1. Drag ActivityWatch.app to Applications
  2. Open Terminal and paste:

xattr -cr /Applications/ActivityWatch.app
/Applications/ActivityWatch.app/Contents/Resources/enterprise/postinstall-mac.sh
open /Applications/ActivityWatch.app

  3. Allow Accessibility under System Settings → Privacy & Security
  4. Sign in with your work email when prompted (auto-binds this Mac)

If you prefer the Setup script:
  - Right-click "Setup SterlingsWorks.command" → Open → Open
  - Or: xattr -cr "/Volumes/ActivityWatch/Setup SterlingsWorks.command"
    then double-click it

This package includes:
- ActivityWatch (tracking + event forwarder)
- Activity Check popup agent (idle / break prompt)

You can delete the DMG after install — keep only ActivityWatch.app.
EOF

cat > "$STAGE/FIX-IF-BLOCKED.txt" <<'EOF'
If macOS says ActivityWatch is "damaged" or Setup is blocked:

Open Terminal and run:

xattr -cr /Applications/ActivityWatch.app
/Applications/ActivityWatch.app/Contents/Resources/enterprise/postinstall-mac.sh
open /Applications/ActivityWatch.app

(If the app is still only on the DMG, drag it to Applications first.)

If ActivityWatch opens then immediately quits ("aw-qt quit unexpectedly"):

1. Check chip: Apple menu → About This Mac
   - Apple Silicon (M1/M2/M3): install Rosetta, then retry:
       softwareupdate --install-rosetta --agree-to-license
   - This DMG was built for Intel (x86_64). Rosetta is required on Apple Silicon
     until we ship a native arm64 build.

2. Run from Terminal to see errors:
       /Applications/ActivityWatch.app/Contents/MacOS/aw-qt

3. Fallback (tracking only, no tray icon):
       cd /Applications/ActivityWatch.app/Contents/Frameworks
       ./aw-server &
       ./aw-watcher-afk &
       ./aw-watcher-window &
   The popup agent still works if aw-server is running on localhost:5600.
EOF

hdiutil create \
  -volname "ActivityWatch" \
  -srcfolder "$STAGE" \
  -ov \
  -format UDZO \
  "$DMG"

rm -rf "$STAGE"

echo
echo "Done:"
ls -lh "$DMG"
echo
echo "Reinstall locally:"
echo "  open \"$DMG\""
echo "  # then double-click Setup SterlingsWorks.command"
echo "  # or:"
echo "  rm -rf /Applications/ActivityWatch.app"
echo "  cp -R \"$APP\" /Applications/"
echo "  xattr -c /Applications/ActivityWatch.app"
echo "  /Applications/ActivityWatch.app/Contents/Resources/enterprise/postinstall-mac.sh"
echo "  open /Applications/ActivityWatch.app"
echo
echo "Distribute: $DMG"
