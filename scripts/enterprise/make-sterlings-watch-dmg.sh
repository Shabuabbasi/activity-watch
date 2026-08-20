#!/usr/bin/env bash
# Build the branded Sterlings Watch .app + .dmg.
#
# Separate from make-dmg-from-zip.sh — that script still produces ActivityWatch.app /
# ActivityWatch.dmg unchanged. This writes only:
#   dist/SterlingsWatch.app
#   dist/SterlingsWatch.dmg
#
# Differences vs classic DMG:
#   - App / volume name: Sterlings Watch
#   - Menu-bar logo + always-on Quit (via assets/brand.json)
#   - Hides the AW tray icon (STERLINGS_HIDE_AW_TRAY=1 in the launcher)
#
# Prerequisites: run `SKIP_DMG=1 ./scripts/enterprise/build-mac.sh` first
# Usage:
#   ./scripts/enterprise/make-sterlings-watch-dmg.sh

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

SRC="$ROOT/dist/activitywatch"
AW_QT_SRC="$ROOT/aw-qt/dist/aw-qt"
APP="$ROOT/dist/SterlingsWatch.app"
DMG="$ROOT/dist/SterlingsWatch.dmg"
AGENT_SRC="$ROOT/enterprise-agent"
POSTINSTALL_SRC="$ROOT/scripts/enterprise/postinstall-mac.sh"
LOGO_PNG="$ROOT/activitywatch-dashboard/client/src/public/Desktop-dmg-logo.png"
ICON_ICNS="$ROOT/dist/.sterlings-watch-icon.icns"

if [[ ! -d "$SRC" ]]; then
  echo "ERROR: $SRC not found. Run build-mac.sh / make package first."
  exit 1
fi

# Rebuild aw-qt so STERLINGS_HIDE_AW_TRAY is compiled in. Set REBUILD_AW_QT=0 to
# reuse an existing aw-qt/dist (AW tray may still show until you rebuild).
if [[ ! -x "$AW_QT_SRC/aw-qt" ]] || [[ "${REBUILD_AW_QT:-0}" == "1" ]]; then
  echo "==> Building standalone aw-qt (needed for STERLINGS_HIDE_AW_TRAY)"
  if [[ -f "$ROOT/.venv/bin/activate" ]]; then
    # shellcheck disable=SC1091
    source "$ROOT/.venv/bin/activate"
  fi
  if ! command -v pyinstaller >/dev/null 2>&1; then
    echo "ERROR: pyinstaller not on PATH. Activate .venv or run: pip install pyinstaller"
    exit 1
  fi
  make --directory=aw-qt package
elif [[ ! -x "$AW_QT_SRC/aw-qt" ]]; then
  echo "==> Building standalone aw-qt (no existing package found)"
  if [[ -f "$ROOT/.venv/bin/activate" ]]; then
    # shellcheck disable=SC1091
    source "$ROOT/.venv/bin/activate"
  fi
  make --directory=aw-qt package
else
  echo "==> Reusing existing aw-qt package (set REBUILD_AW_QT=1 after trayicon.py changes)"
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

if [[ ! -f "$LOGO_PNG" ]]; then
  echo "ERROR: menu logo missing at $LOGO_PNG"
  exit 1
fi

echo "==> Building app icon (.icns) from Desktop-dmg-logo.png"
ICONSET="$ROOT/dist/.sterlings-watch-icon.iconset"
rm -rf "$ICONSET" "$ICON_ICNS"
mkdir -p "$ICONSET"
# iconutil is picky about exact pixel sizes — generate each name explicitly.
sips -z 16 16 "$LOGO_PNG" --out "$ICONSET/icon_16x16.png" >/dev/null
sips -z 32 32 "$LOGO_PNG" --out "$ICONSET/diana.k@example.org" >/dev/null
sips -z 32 32 "$LOGO_PNG" --out "$ICONSET/icon_32x32.png" >/dev/null
sips -z 64 64 "$LOGO_PNG" --out "$ICONSET/ivan.p@example.net" >/dev/null
sips -z 128 128 "$LOGO_PNG" --out "$ICONSET/icon_128x128.png" >/dev/null
sips -z 256 256 "$LOGO_PNG" --out "$ICONSET/wendy.h@example.net" >/dev/null
sips -z 256 256 "$LOGO_PNG" --out "$ICONSET/icon_256x256.png" >/dev/null
sips -z 512 512 "$LOGO_PNG" --out "$ICONSET/wendy.h@example.net" >/dev/null
sips -z 512 512 "$LOGO_PNG" --out "$ICONSET/icon_512x512.png" >/dev/null
sips -z 1024 1024 "$LOGO_PNG" --out "$ICONSET/walt.e@example.net" >/dev/null
if ! iconutil -c icns "$ICONSET" -o "$ICON_ICNS" 2>/dev/null; then
  echo "WARNING: iconutil failed — falling back to ActivityWatch .icns for Dock icon"
  FALLBACK_ICNS="$ROOT/aw-qt/media/logo/logo.icns"
  if [[ -f "$FALLBACK_ICNS" ]]; then
    cp "$FALLBACK_ICNS" "$ICON_ICNS"
  else
    echo "ERROR: no icon available"
    exit 1
  fi
fi
rm -rf "$ICONSET"

echo "==> Building $APP (Sterlings Watch — hidden AW tray + branded menu)"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Frameworks/aw-qt-app" "$APP/Contents/Resources"

rsync -a --delete "$AW_QT_SRC/" "$APP/Contents/Frameworks/aw-qt-app/"
chmod +x "$APP/Contents/Frameworks/aw-qt-app/aw-qt"
for mod in aw-server aw-watcher-afk aw-watcher-window aw-watcher-input; do
  if [[ -d "$SRC/$mod" ]]; then
    rsync -a --delete "$SRC/$mod/" "$APP/Contents/Frameworks/$mod/"
    ln -sfn "../$mod" "$APP/Contents/Frameworks/aw-qt-app/$mod"
  fi
done

# Finder launches MacOS/aw-qt; hide the classic AW tray — Sterlings Watch menu is enough.
cat > "$APP/Contents/MacOS/aw-qt" <<'LAUNCHER'
#!/bin/bash
set -euo pipefail
APP_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export STERLINGS_HIDE_AW_TRAY=1
cd "$APP_ROOT/Frameworks/aw-qt-app"
exec "$APP_ROOT/Frameworks/aw-qt-app/aw-qt" "$@"
LAUNCHER
chmod +x "$APP/Contents/MacOS/aw-qt"

cp "$ICON_ICNS" "$APP/Contents/Resources/logo.icns"

echo "==> Prebuilding Swift menu helpers"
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

echo "==> Bundling enterprise-agent + Sterlings Watch brand marker"
mkdir -p "$APP/Contents/Resources/enterprise"
rsync -a --delete \
  --exclude '__pycache__' \
  --exclude '*.pyc' \
  --exclude '.DS_Store' \
  --exclude 'assets/brand.json' \
  "$AGENT_SRC/" "$APP/Contents/Resources/enterprise-agent/"

# Brand assets only in this DMG (classic ActivityWatch.dmg never gets these).
mkdir -p "$APP/Contents/Resources/enterprise-agent/assets"
cp "$LOGO_PNG" "$APP/Contents/Resources/enterprise-agent/assets/menu-bar-logo.png"
cat > "$APP/Contents/Resources/enterprise-agent/assets/brand.json" <<'BRAND'
{
  "name": "Sterlings Watch",
  "alwaysQuit": true,
  "menuLogo": "menu-bar-logo.png"
}
BRAND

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
  <string>SterlingsWatch</string>
  <key>CFBundleDisplayName</key>
  <string>Sterlings Watch</string>
  <key>CFBundleIdentifier</key>
  <string>com.sterlingsworks.SterlingsWatch</string>
  <key>CFBundleVersion</key>
  <string>1.0.0</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0.0</string>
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
  <string>Sterlings Watch needs Apple Events to track the active window.</string>
</dict>
</plist>
PLIST

test -x "$APP/Contents/Frameworks/aw-qt-app/aw-qt" || { echo "ERROR: aw-qt-app/aw-qt missing"; exit 1; }
test -x "$APP/Contents/Frameworks/aw-server/aw-server" || { echo "ERROR: Frameworks/aw-server missing"; exit 1; }
test -x "$APP/Contents/MacOS/aw-qt" || { echo "ERROR: MacOS launcher missing"; exit 1; }
test -d "$APP/Contents/Resources/enterprise-agent/sterlings_idle_agent" \
  || { echo "ERROR: bundled enterprise-agent missing"; exit 1; }
test -f "$APP/Contents/Resources/enterprise-agent/assets/brand.json" \
  || { echo "ERROR: brand.json missing"; exit 1; }
test -f "$APP/Contents/Resources/enterprise-agent/assets/menu-bar-logo.png" \
  || { echo "ERROR: menu-bar-logo.png missing"; exit 1; }
test -x "$APP/Contents/Resources/enterprise-agent/bin/macos-status-menu" \
  || { echo "ERROR: macos-status-menu missing"; exit 1; }
test -x "$APP/Contents/Resources/enterprise/postinstall-mac.sh" \
  || { echo "ERROR: bundled postinstall missing"; exit 1; }

echo "==> Creating $DMG"
rm -f "$DMG"
STAGE="$ROOT/dist/sterlings-watch-dmg-stage"
rm -rf "$STAGE"
mkdir -p "$STAGE"
cp -R "$APP" "$STAGE/SterlingsWatch.app"
ln -s /Applications "$STAGE/Applications"

cat > "$STAGE/Setup Sterlings Watch.command" <<'EOF'
#!/bin/bash
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
APP_SRC="$HERE/SterlingsWatch.app"
APP_DST="/Applications/SterlingsWatch.app"
DEFAULT_URL="https://api-activity.sterlingstech.com/api/events/ingest"
BACKEND_URL="${1:-${BACKEND_URL:-$DEFAULT_URL}}"

echo "Sterlings Watch — Mac setup"
echo

if [[ ! -d "$APP_SRC" ]]; then
  echo "ERROR: SterlingsWatch.app not found next to this Setup script."
  read -r -p "Press Enter to close…" _
  exit 1
fi

echo "==> Installing SterlingsWatch.app to /Applications"
rm -rf "$APP_DST"
cp -R "$APP_SRC" "$APP_DST"
xattr -cr "$APP_DST" 2>/dev/null || true

POSTINSTALL="$APP_DST/Contents/Resources/enterprise/postinstall-mac.sh"
if [[ ! -x "$POSTINSTALL" ]]; then
  echo "ERROR: bundled postinstall missing at $POSTINSTALL"
  read -r -p "Press Enter to close…" _
  exit 1
fi

echo "==> Configuring backend + Activity Check agent"
"$POSTINSTALL" "$BACKEND_URL"

echo
echo "Done."
echo "  1. Open /Applications/SterlingsWatch.app (right-click → Open if blocked)."
echo "  2. Allow Accessibility under System Settings → Privacy & Security."
echo "  3. Sign in when the Sterlings Watch menu prompts you."
echo
read -r -p "Press Enter to close…" _
EOF
chmod +x "$STAGE/Setup Sterlings Watch.command"

cat > "$STAGE/README.txt" <<'EOF'
Sterlings Watch (macOS)

One app: tracking + sign-in / Activity Check menu.

Install
-------
1. Drag SterlingsWatch.app to Applications, or double-click
   "Setup Sterlings Watch.command"
2. Allow Accessibility (and Screen Recording if asked)
3. Sign in from the menu-bar icon (Sterlings Watch logo)

If macOS says the app is "damaged":
  xattr -cr /Applications/SterlingsWatch.app
  /Applications/SterlingsWatch.app/Contents/Resources/enterprise/postinstall-mac.sh
  open /Applications/SterlingsWatch.app

This build is separate from ActivityWatch.dmg — install one or the other.
EOF

cat > "$STAGE/FIX-IF-BLOCKED.txt" <<'EOF'
If macOS blocks Sterlings Watch:

  xattr -cr /Applications/SterlingsWatch.app
  /Applications/SterlingsWatch.app/Contents/Resources/enterprise/postinstall-mac.sh
  open /Applications/SterlingsWatch.app

Apple Silicon: if the app quits immediately, install Rosetta:
  softwareupdate --install-rosetta --agree-to-license
EOF

hdiutil create \
  -volname "Sterlings Watch" \
  -srcfolder "$STAGE" \
  -ov \
  -format UDZO \
  "$DMG"

rm -rf "$STAGE" "$ICON_ICNS"

echo
echo "Done (classic ActivityWatch.dmg was not modified):"
ls -lh "$DMG" "$APP"
echo
echo "Install locally:"
echo "  open \"$DMG\""
echo "  # then double-click Setup Sterlings Watch.command"
echo
echo "Distribute: $DMG"
