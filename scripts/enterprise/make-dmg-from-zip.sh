#!/usr/bin/env bash
# Wrap dist/activitywatch (from `make package`) into a real ActivityWatch.app + DMG.
#
# PyInstaller onedir binaries look for deps in Contents/Frameworks/ when the
# executable lives in Contents/MacOS/. Layout:
#   Contents/MacOS/aw-qt          ← only the executable
#   Contents/Frameworks/*         ← Python, Qt, watchers, base_library.zip, …
#
# Prefer official path when it works: `make dist/ActivityWatch.app && make dist/ActivityWatch.dmg`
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

echo "==> Building $APP (MacOS/aw-qt + Frameworks/* — PyInstaller .app layout)"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Frameworks" "$APP/Contents/Resources"

rsync -a --delete "$SRC/" "$APP/Contents/Frameworks/"
mv "$APP/Contents/Frameworks/aw-qt" "$APP/Contents/MacOS/aw-qt"
chmod +x "$APP/Contents/MacOS/aw-qt"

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

echo "==> Creating $DMG"
rm -f "$DMG"
STAGE="$ROOT/dist/dmg-stage"
rm -rf "$STAGE"
mkdir -p "$STAGE"
cp -R "$APP" "$STAGE/ActivityWatch.app"
ln -s /Applications "$STAGE/Applications"

cat > "$STAGE/README.txt" <<'EOF'
Sterlings Works — ActivityWatch agent (macOS)

1. Drag ActivityWatch.app to Applications (do NOT run from this DMG window).
2. Eject this disk image (sidebar eject button).
3. Open /Applications/ActivityWatch.app (right-click → Open if Gatekeeper blocks it).
4. Allow Accessibility under System Settings → Privacy & Security.
5. Run postinstall (or ask IT) for backend_url:
     ./scripts/enterprise/postinstall-mac.sh

You can delete ActivityWatch.dmg from Applications after installing — keep only ActivityWatch.app.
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
echo "  rm -rf /Applications/ActivityWatch.app"
echo "  cp -R \"$APP\" /Applications/"
echo "  xattr -dr com.apple.quarantine /Applications/ActivityWatch.app"
echo "  open /Applications/ActivityWatch.app"
echo
echo "Distribute: $DMG"
