#!/usr/bin/env bash
# Install the Sterlings Works idle agent as a per-user macOS LaunchAgent (login item).
#
# Usage:
#   ./install-macos.sh --api-url https://api-activity.example.com
#   ./install-macos.sh --api-url http://localhost:4000 --agent-token s3cret
#   ./install-macos.sh --api-url ... --hostname MacBook-Pro-2.local --log-level DEBUG
#
# Options (all optional except --api-url on a first install):
#   --api-url URL       Base URL of the enterprise API
#   --agent-token TOK   Shared secret sent as X-Agent-Token (omit if unused)
#   --aw-url URL        Local ActivityWatch base URL (default http://localhost:5600)
#   --hostname NAME     Override the device hostname (default: read from ActivityWatch)
#   --interval N        Heartbeat seconds (default: whatever the API asks for)
#   --log-level LEVEL   CRITICAL|ERROR|WARNING|INFO|DEBUG
#   --python PATH       Python 3 interpreter to run under (default: first python3 on PATH)
#
# Existing config values are preserved when the matching option is not passed.

set -euo pipefail

LABEL="com.sterlingsworks.idleagent"
AGENT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TEMPLATE="${AGENT_DIR}/${LABEL}.plist"
LAUNCH_AGENTS_DIR="${HOME}/Library/LaunchAgents"
PLIST_PATH="${LAUNCH_AGENTS_DIR}/${LABEL}.plist"
CONFIG_DIR="${HOME}/Library/Application Support/SterlingsWorks"
CONFIG_PATH="${CONFIG_DIR}/idle-agent.json"
LOG_PATH="${HOME}/Library/Logs/sterlings-idle-agent.log"

API_URL=""
AGENT_TOKEN=""
AW_URL=""
HOSTNAME_OVERRIDE=""
INTERVAL=""
LOG_LEVEL=""
PYTHON_BIN=""

die() {
  echo "error: $*" >&2
  exit 1
}

has_tkinter() {
  local py="$1"
  "$py" - <<'PYEOF' >/dev/null 2>&1
import tkinter
PYEOF
}

pick_python() {
  local candidate=""
  if [[ -n "$PYTHON_BIN" ]]; then
    printf '%s\n' "$PYTHON_BIN"
    return 0
  fi

  # Prefer an interpreter with tkinter so Activity Check can show a live countdown.
  for candidate in "$(command -v python3 || true)" /usr/bin/python3; do
    [[ -n "$candidate" && -x "$candidate" ]] || continue
    if has_tkinter "$candidate"; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done

  candidate="$(command -v python3 || true)"
  [[ -n "$candidate" && -x "$candidate" ]] || return 1
  printf '%s\n' "$candidate"
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --api-url) API_URL="${2:-}"; shift 2 ;;
    --agent-token) AGENT_TOKEN="${2:-}"; shift 2 ;;
    --aw-url) AW_URL="${2:-}"; shift 2 ;;
    --hostname) HOSTNAME_OVERRIDE="${2:-}"; shift 2 ;;
    --interval) INTERVAL="${2:-}"; shift 2 ;;
    --log-level) LOG_LEVEL="${2:-}"; shift 2 ;;
    --python) PYTHON_BIN="${2:-}"; shift 2 ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    *) die "unknown option: $1" ;;
  esac
done

[[ "$(uname -s)" == "Darwin" ]] || die "this installer is macOS only"
[[ -f "$TEMPLATE" ]] || die "missing LaunchAgent template: $TEMPLATE"

PYTHON_BIN="$(pick_python || true)"
[[ -n "$PYTHON_BIN" && -x "$PYTHON_BIN" ]] || die "no usable python3 found; pass --python /path/to/python3"

"$PYTHON_BIN" - <<'PYEOF' || die "$PYTHON_BIN is too old; Python 3.9 or newer is required"
import sys
raise SystemExit(0 if sys.version_info >= (3, 9) else 1)
PYEOF

if has_tkinter "$PYTHON_BIN"; then
  echo "Using tkinter-capable Python: $PYTHON_BIN"
else
  echo "warning: $PYTHON_BIN has no tkinter; Activity Check will use static osascript countdown" >&2
fi

mkdir -p "$CONFIG_DIR" "$LAUNCH_AGENTS_DIR" "$(dirname "$LOG_PATH")"

build_swift_helper() {
  local source_name="$1" helper_name="$2" fallback="$3"
  local swift_source="${AGENT_DIR}/${source_name}"
  local swift_helper="${AGENT_DIR}/bin/${helper_name}"

  [[ -f "$swift_source" ]] && command -v swiftc >/dev/null 2>&1 || return 0
  [[ ! -x "$swift_helper" || "$swift_source" -nt "$swift_helper" ]] || return 0

  mkdir -p "${AGENT_DIR}/bin"
  if swiftc -o "$swift_helper" "$swift_source" -framework AppKit -framework Foundation; then
    chmod +x "$swift_helper"
    echo "Built helper: $swift_helper"
  else
    echo "warning: could not build $swift_helper; $fallback" >&2
  fi
}

build_swift_helper macos_countdown_alert.swift macos-countdown-alert \
  "popup will use osascript fallback"
build_swift_helper macos_login_window.swift macos-login-window \
  "sign-in will use a plain osascript prompt"
build_swift_helper macos_status_menu.swift macos-status-menu \
  "menu-bar Sign out will be unavailable"

# Merge the requested settings into the existing config so a re-install does not
# silently discard a token or hostname that was set on a previous run.
CONFIG_PATH="$CONFIG_PATH" AGENT_DIR="$AGENT_DIR" \
API_URL="$API_URL" AGENT_TOKEN="$AGENT_TOKEN" AW_URL="$AW_URL" \
HOSTNAME_OVERRIDE="$HOSTNAME_OVERRIDE" INTERVAL="$INTERVAL" LOG_LEVEL="$LOG_LEVEL" \
"$PYTHON_BIN" - <<'PYEOF' || die "could not write $CONFIG_PATH"
import json
import os
import sys

sys.path.insert(0, os.environ["AGENT_DIR"])
from sterlings_idle_agent.config import derive_dashboard_url

path = os.environ["CONFIG_PATH"]
try:
    with open(path, encoding="utf-8") as handle:
        config = json.load(handle)
    if not isinstance(config, dict):
        config = {}
except (FileNotFoundError, ValueError):
    config = {}

mapping = {
    "API_URL": "apiUrl",
    "AGENT_TOKEN": "agentToken",
    "AW_URL": "awUrl",
    "HOSTNAME_OVERRIDE": "hostname",
    "LOG_LEVEL": "logLevel",
}
for env_name, key in mapping.items():
    value = os.environ.get(env_name, "").strip()
    if value:
        config[key] = value

interval = os.environ.get("INTERVAL", "").strip()
if interval:
    try:
        config["intervalSeconds"] = float(interval)
    except ValueError:
        print("error: --interval must be a number", file=sys.stderr)
        raise SystemExit(1)

config.setdefault("apiUrl", "http://localhost:4000")
config.setdefault("awUrl", "http://localhost:5600")
config["dashboardUrl"] = derive_dashboard_url(config["apiUrl"], config.get("dashboardUrl"))

with open(path, "w", encoding="utf-8") as handle:
    json.dump(config, handle, indent=2, sort_keys=True)
    handle.write("\n")
os.chmod(path, 0o600)
print("apiUrl = {}".format(config["apiUrl"]))
print("dashboardUrl = {}".format(config["dashboardUrl"]))
PYEOF

sed \
  -e "s|@PYTHON@|${PYTHON_BIN}|g" \
  -e "s|@AGENT_DIR@|${AGENT_DIR}|g" \
  -e "s|@LOG_PATH@|${LOG_PATH}|g" \
  "$TEMPLATE" > "$PLIST_PATH"

plutil -lint "$PLIST_PATH" >/dev/null || die "generated plist is invalid: $PLIST_PATH"

GUI_TARGET="gui/$(id -u)"
if launchctl print "${GUI_TARGET}/${LABEL}" >/dev/null 2>&1; then
  launchctl bootout "${GUI_TARGET}/${LABEL}" >/dev/null 2>&1 || true
else
  launchctl unload "$PLIST_PATH" >/dev/null 2>&1 || true
fi

if ! launchctl bootstrap "$GUI_TARGET" "$PLIST_PATH" 2>/dev/null; then
  launchctl unload "$PLIST_PATH" >/dev/null 2>&1 || true
  if ! launchctl load -w "$PLIST_PATH" 2>/dev/null; then
    echo "warning: launchctl could not load ${LABEL}; trying kickstart after enable" >&2
  fi
fi
launchctl enable "${GUI_TARGET}/${LABEL}" >/dev/null 2>&1 || true
if ! launchctl kickstart -k "${GUI_TARGET}/${LABEL}" 2>/dev/null; then
  # Fallback: start once in the background if LaunchAgent domain is flaky.
  (
    cd "$AGENT_DIR"
    PYTHONPATH="$AGENT_DIR" PYTHONUNBUFFERED=1 \
      nohup "$PYTHON_BIN" -m sterlings_idle_agent >>"$LOG_PATH" 2>&1 &
  ) || true
  echo "warning: kickstart failed; started agent once in background — log in again after reboot if SW menu is missing" >&2
fi

# Fail loud if the SW status-menu binary was not shipped in the DMG.
if [[ ! -x "${AGENT_DIR}/bin/macos-status-menu" ]]; then
  echo "warning: ${AGENT_DIR}/bin/macos-status-menu missing — SW Sign out menu will not appear" >&2
  echo "         Reinstall from a DMG built with make-dmg-from-zip.sh (helpers are prebuilt)." >&2
else
  echo "Status menu helper: ${AGENT_DIR}/bin/macos-status-menu"
fi

echo "Installed: $PLIST_PATH"
echo "Config:    $CONFIG_PATH"
echo "Log:       $LOG_PATH"
echo "Python:    $PYTHON_BIN"
echo
echo "Next steps:"
echo "  1. Confirm ActivityWatch is running:  curl -s http://localhost:5600/api/0/buckets/"
echo "  2. Watch the agent start up:          tail -f \"$LOG_PATH\""
echo "  3. After sign-in, the SW menu bar icon (Sign out / Open Dashboard) should appear."
echo "  4. Restart the agent after config changes:"
echo "     launchctl kickstart -k ${GUI_TARGET}/${LABEL}"
