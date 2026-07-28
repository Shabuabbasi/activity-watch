#!/usr/bin/env bash
# Start ActivityWatch tracking on macOS when the tray app (aw-qt) won't open.
#
# Usage:
#   ./scripts/enterprise/start-mac-services.sh
#
# Prefers the dev .venv build (reliable on this repo). Falls back to the bundled
# binaries inside /Applications/ActivityWatch.app if no venv is found.

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
LOG_DIR="${HOME}/Library/Logs"
APP_FW="/Applications/ActivityWatch.app/Contents/Frameworks"

mkdir -p "$LOG_DIR"

start_one() {
  local name="$1"
  local bin="$2"
  local log="${LOG_DIR}/activitywatch-${name}.log"
  if pgrep -f "$bin" >/dev/null 2>&1; then
    echo "already running: $name"
    return 0
  fi
  echo "starting $name"
  nohup "$bin" >"$log" 2>&1 &
  sleep 1
}

pick_bins() {
  if [[ -f "$ROOT/.venv/bin/aw-server" ]]; then
    # shellcheck disable=SC1091
    source "$ROOT/.venv/bin/activate"
    AW_SERVER="$(command -v aw-server)"
    AW_AFK="$(command -v aw-watcher-afk)"
    AW_WIN="$(command -v aw-watcher-window)"
    echo "using dev .venv binaries"
  elif [[ -x "$APP_FW/aw-server/aw-server" ]]; then
    AW_SERVER="$APP_FW/aw-server/aw-server"
    AW_AFK="$APP_FW/aw-watcher-afk/aw-watcher-afk"
    AW_WIN="$APP_FW/aw-watcher-window/aw-watcher-window"
    echo "using bundled /Applications/ActivityWatch.app binaries"
  else
    echo "ERROR: no aw-server found. Install ActivityWatch.app or run build-mac.sh first." >&2
    exit 1
  fi
}

pick_bins
start_one "aw-server" "$AW_SERVER"
sleep 2
start_one "aw-watcher-afk" "$AW_AFK"
start_one "aw-watcher-window" "$AW_WIN"

if curl -sf http://localhost:5600/api/0/buckets/ >/dev/null; then
  echo "OK: aw-server responding on http://localhost:5600"
else
  echo "WARNING: aw-server not responding yet — check ${LOG_DIR}/activitywatch-aw-server.log"
fi

LABEL="com.sterlingsworks.idleagent"
if launchctl print "gui/$(id -u)/${LABEL}" >/dev/null 2>&1; then
  launchctl kickstart -k "gui/$(id -u)/${LABEL}" 2>/dev/null || true
  echo "restarted popup agent (${LABEL})"
else
  POSTINSTALL="/Applications/ActivityWatch.app/Contents/Resources/enterprise/postinstall-mac.sh"
  if [[ -x "$POSTINSTALL" ]]; then
    echo "popup agent not installed — run: $POSTINSTALL"
  fi
fi

echo
echo "Next: assign this Mac under Admin -> Devices on the dashboard."
echo "Log:  tail -f ${HOME}/Library/Logs/sterlings-idle-agent.log"
