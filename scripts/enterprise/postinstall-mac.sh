#!/usr/bin/env bash
# Configure ActivityWatch on macOS to forward events to the Sterlings Works backend,
# and install the bundled Activity Check (idle popup) agent from ActivityWatch.app.
#
# Usage:
#   ./postinstall-mac.sh
#   BACKEND_URL=https://your-domain.com/api/events/ingest ./postinstall-mac.sh
#   ./postinstall-mac.sh https://your-domain.com/api/events/ingest
#   AGENT_TOKEN=secret ./postinstall-mac.sh https://your-domain.com/api/events/ingest
#
# After running: restart ActivityWatch / aw-server (or log out and back in if using Launch Agents).

set -euo pipefail

DEFAULT_BACKEND_URL="https://api-activity.sterlingstech.com/api/events/ingest"
BACKEND_URL="${1:-${BACKEND_URL:-$DEFAULT_BACKEND_URL}}"
AGENT_TOKEN="${AGENT_TOKEN:-}"

# Strip trailing slash from base URLs if someone passes the site root by mistake.
if [[ "$BACKEND_URL" != */api/events/ingest ]]; then
  BACKEND_URL="${BACKEND_URL%/}/api/events/ingest"
fi

# Idle agent talks to the API root (not the ingest path).
API_URL="${BACKEND_URL%/api/events/ingest}"
API_URL="${API_URL%/}"

CONFIG_DIR="${HOME}/Library/Application Support/activitywatch/aw-server"
CONFIG_FILE="${CONFIG_DIR}/aw-server.toml"

APP_CANDIDATES=(
  "/Applications/ActivityWatch.app"
  "${HOME}/Applications/ActivityWatch.app"
)

# When this script is packaged inside the .app, prefer that bundle.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ "$SCRIPT_DIR" == */Contents/Resources/enterprise ]]; then
  APP_CANDIDATES=("$(cd "$SCRIPT_DIR/../../.." && pwd)" "${APP_CANDIDATES[@]}")
fi

find_app() {
  local candidate=""
  for candidate in "${APP_CANDIDATES[@]}"; do
    if [[ -d "$candidate/Contents/Resources/enterprise-agent" ]]; then
      printf '%s\n' "$candidate"
      return 0
    fi
  done
  return 1
}

mkdir -p "$CONFIG_DIR"

cat > "$CONFIG_FILE" <<EOF
[server]
host = "localhost"
port = "5600"
storage = "peewee"
cors_origins = ""
backend_url = "${BACKEND_URL}"

[server.custom_static]

[server-testing]
host = "localhost"
port = "5666"
storage = "peewee"
cors_origins = ""
backend_url = "${BACKEND_URL}"

[server-testing.custom_static]
EOF

echo "Wrote: $CONFIG_FILE"
echo "backend_url = ${BACKEND_URL}"
echo

APP="$(find_app || true)"
AGENT_DIR=""
if [[ -n "$APP" ]]; then
  AGENT_DIR="${APP}/Contents/Resources/enterprise-agent"
fi

# Dev / repo fallback when the DMG app is not installed yet.
if [[ -z "$AGENT_DIR" || ! -d "$AGENT_DIR" ]]; then
  REPO_AGENT="$(cd "$SCRIPT_DIR/../.." && pwd)/enterprise-agent"
  if [[ -d "$REPO_AGENT/sterlings_idle_agent" ]]; then
    AGENT_DIR="$REPO_AGENT"
  fi
fi

if [[ -n "$AGENT_DIR" && -x "$AGENT_DIR/install-macos.sh" ]]; then
  echo "==> Installing Activity Check popup agent from:"
  echo "    $AGENT_DIR"
  INSTALL_ARGS=(--api-url "$API_URL" --aw-url "http://localhost:5600")
  if [[ -n "$AGENT_TOKEN" ]]; then
    INSTALL_ARGS+=(--agent-token "$AGENT_TOKEN")
  fi
  "$AGENT_DIR/install-macos.sh" "${INSTALL_ARGS[@]}"
else
  echo "WARNING: bundled idle agent not found."
  echo "  Install ActivityWatch.app to /Applications (from the DMG), then re-run this script."
  echo "  Or install manually from enterprise-agent/: ./install-macos.sh --api-url $API_URL"
fi

install_aw_launchagents() {
  local app="$1"
  local fw="${app}/Contents/Frameworks"
  local aw_server="${fw}/aw-server/aw-server"
  local aw_afk="${fw}/aw-watcher-afk/aw-watcher-afk"
  local aw_window="${fw}/aw-watcher-window/aw-watcher-window"
  local tpl_dir
  local la_dir="${HOME}/Library/LaunchAgents"
  local log_dir="${HOME}/Library/Logs"
  local gui_target="gui/$(id -u)"

  if [[ "$SCRIPT_DIR" == */Contents/Resources/enterprise ]]; then
    tpl_dir="$SCRIPT_DIR"
  else
    tpl_dir="$(cd "$SCRIPT_DIR" && pwd)"
  fi

  [[ -x "$aw_server" && -x "$aw_afk" && -x "$aw_window" ]] || {
    echo "WARNING: bundled ActivityWatch binaries missing — skipping service LaunchAgents."
    return 0
  }

  mkdir -p "$la_dir" "$log_dir"

  install_one() {
    local label="$1"
    local template="$2"
    local binary="$3"
    local workdir="$4"
    local out="${la_dir}/${label}.plist"
    sed \
      -e "s|@AW_SERVER@|${aw_server}|g" \
      -e "s|@AW_SERVER_DIR@|$(dirname "$aw_server")|g" \
      -e "s|@AW_AFK@|${aw_afk}|g" \
      -e "s|@AW_AFK_DIR@|$(dirname "$aw_afk")|g" \
      -e "s|@AW_WINDOW@|${aw_window}|g" \
      -e "s|@AW_WINDOW_DIR@|$(dirname "$aw_window")|g" \
      -e "s|@LOG_DIR@|${log_dir}|g" \
      "$template" > "$out"
    plutil -lint "$out" >/dev/null
    if launchctl print "${gui_target}/${label}" >/dev/null 2>&1; then
      launchctl bootout "${gui_target}/${label}" >/dev/null 2>&1 || true
    fi
    launchctl bootstrap "$gui_target" "$out" 2>/dev/null || launchctl load -w "$out"
    echo "Installed LaunchAgent: $label"
  }

  echo "==> Installing ActivityWatch background services (aw-server + watchers)"
  install_one "com.sterlingsworks.activitywatch.server" \
    "${tpl_dir}/com.sterlingsworks.activitywatch.server.plist" \
    "$aw_server" "$(dirname "$aw_server")"
  install_one "com.sterlingsworks.activitywatch.afk" \
    "${tpl_dir}/com.sterlingsworks.activitywatch.afk.plist" \
    "$aw_afk" "$(dirname "$aw_afk")"
  install_one "com.sterlingsworks.activitywatch.window" \
    "${tpl_dir}/com.sterlingsworks.activitywatch.window.plist" \
    "$aw_window" "$(dirname "$aw_window")"
}

if [[ -n "${APP:-}" ]]; then
  # aw-qt starts aw-server + watchers; only install separate LaunchAgents when requested.
  if [[ "${INSTALL_AW_LAUNCHAGENTS:-0}" == "1" ]]; then
    install_aw_launchagents "$APP"
  else
    echo "==> Skipping separate aw-server LaunchAgents (aw-qt tray starts them)"
    GUI_TARGET="gui/$(id -u)"
    for label in com.sterlingsworks.activitywatch.server com.sterlingsworks.activitywatch.afk com.sterlingsworks.activitywatch.window; do
      launchctl bootout "${GUI_TARGET}/${label}" >/dev/null 2>&1 || true
      rm -f "${HOME}/Library/LaunchAgents/${label}.plist"
    done
  fi
fi

echo
echo "Next steps:"
echo "  1. Open /Applications/ActivityWatch.app — menu bar icon should appear."
echo "  2. Grant Accessibility (and Screen Recording if prompted) under"
echo "     System Settings → Privacy & Security."
echo "  3. On first launch the desktop agent asks the employee to sign in."
echo "     That login auto-binds this Mac to their account (no admin Devices assign step)."
echo "  4. Confirm the device appears under Admin → Devices with the employee name."
echo "  4. Assign the hostname to an employee (required before the popup can resolve)."
echo "  5. Service logs:"
echo "       tail -f ~/Library/Logs/sterlings-idle-agent.log"
