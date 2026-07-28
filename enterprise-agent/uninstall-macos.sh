#!/usr/bin/env bash
# Remove the Sterlings Works idle agent LaunchAgent.
#
# Usage:
#   ./uninstall-macos.sh            # unload and delete the LaunchAgent
#   ./uninstall-macos.sh --purge    # also delete the config, queue and log file

set -euo pipefail

LABEL="com.sterlingsworks.idleagent"
PLIST_PATH="${HOME}/Library/LaunchAgents/${LABEL}.plist"
CONFIG_DIR="${HOME}/Library/Application Support/SterlingsWorks"
LOG_PATH="${HOME}/Library/Logs/sterlings-idle-agent.log"

PURGE=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --purge) PURGE=1; shift ;;
    -h|--help) sed -n '2,8p' "$0"; exit 0 ;;
    *) echo "error: unknown option: $1" >&2; exit 1 ;;
  esac
done

GUI_TARGET="gui/$(id -u)"
if launchctl print "${GUI_TARGET}/${LABEL}" >/dev/null 2>&1; then
  launchctl bootout "${GUI_TARGET}/${LABEL}" >/dev/null 2>&1 || true
  echo "Unloaded ${LABEL}"
elif [[ -f "$PLIST_PATH" ]]; then
  launchctl unload "$PLIST_PATH" >/dev/null 2>&1 || true
  echo "Unloaded ${LABEL}"
else
  echo "${LABEL} was not loaded"
fi

if [[ -f "$PLIST_PATH" ]]; then
  rm -f "$PLIST_PATH"
  echo "Removed $PLIST_PATH"
fi

if [[ "$PURGE" -eq 1 ]]; then
  rm -rf "$CONFIG_DIR"
  rm -f "$LOG_PATH"
  echo "Removed $CONFIG_DIR and $LOG_PATH"
else
  echo "Kept $CONFIG_DIR (use --purge to remove it)"
fi
