#!/usr/bin/env bash
# Wrap dist/activitywatch (from `make package`) into ActivityWatch.app + DMG.
# Use this when full `aw.spec` BUNDLE hangs (common with pynput on macOS).
#
# Prerequisites: run `SKIP_DMG=1 ./scripts/enterprise/build-mac.sh` first
# Usage:
#   ./scripts/enterprise/make-dmg-from-zip.sh

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

SRC="$ROOT/dist/activitywatch"
APP="$ROOT/dist/ActivityWatch.app"
DMG="$ROOT/dist/ActivityWatch.dmg"
ICON="$ROOT/aw-qt/media/logo/logo.icns"

if [[ ! -d "$SRC" ]]; then
  echo "ERROR: $SRC not found. Run build-mac.sh / make package first."
  exit 1
fi

if [[ ! -x "$SRC/aw-qt" && ! -f "$SRC/aw-qt" ]]; then
  echo "ERROR: $SRC/aw-qt missing — package looks incomplete."
  ls -la "$SRC" | head -30
  exit 1
fi

echo "==> Building $APP from $SRC"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"

# Bundle the portable folder inside Resources
rsync -a --delete "$SRC/" "$APP/Contents/Resources/activitywatch/"

# Launcher: run bundled aw-qt with correct cwd
cat > "$APP/Contents/MacOS/ActivityWatch" <<'LAUNCH'
#!/bin/bash
DIR="$(cd "$(dirname "$0")/../Resources/activitywatch" && pwd)"
cd "$DIR"
exec "$DIR/aw-qt" "$@"
LAUNCH
chmod +x "$APP/Contents/MacOS/ActivityWatch"

if [[ -f "$ICON" ]]; then
  cp "$ICON" "$APP/Contents/Resources/logo.icns"
fi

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
  <string>ActivityWatch</string>
  <key>CFBundleIconFile</key>
  <string>logo</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>LSMinimumSystemVersion</key>
  <string>10.15</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSAppleEventsUsageDescription</key>
  <string>ActivityWatch needs Apple Events to track the active window.</string>
</dict>
</plist>
PLIST

echo "==> Creating $DMG"
rm -f "$DMG"
STAGE="$ROOT/dist/dmg-stage"
rm -rf "$STAGE"
mkdir -p "$STAGE"
cp -R "$APP" "$STAGE/ActivityWatch.app"
ln -s /Applications "$STAGE/Applications"

# Optional one-line install note
cat > "$STAGE/README.txt" <<'EOF'
Sterlings Works — ActivityWatch agent (macOS)

1. Drag ActivityWatch.app to Applications.
2. Open ActivityWatch (right-click → Open if Gatekeeper blocks it).
3. Allow Accessibility under System Settings → Privacy & Security.
4. Run postinstall (or ask IT) so backend_url points at your company server:
     ./scripts/enterprise/postinstall-mac.sh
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
ls -lh "$APP" "$DMG"
echo
echo "Distribute: $DMG"
