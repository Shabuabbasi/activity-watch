#!/usr/bin/env bash
# Run the idle agent from a checkout without installing anything.
#
# Usage:
#   ./run-agent.sh --api-url http://localhost:4000 --log-level DEBUG
#   ./run-agent.sh --once
#   PYTHON=/usr/bin/python3 ./run-agent.sh
#
# All arguments are passed straight through to the agent CLI.

set -euo pipefail

AGENT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export PYTHONPATH="${AGENT_DIR}${PYTHONPATH:+:${PYTHONPATH}}"
export PYTHONUNBUFFERED=1

# Pre-compile the macOS helpers so the first popup and the login window appear
# immediately. The DMG ships them prebuilt; this only rebuilds a stale binary.
if [[ "$(uname -s)" == "Darwin" ]]; then
  for helper in "macos_countdown_alert.swift:macos-countdown-alert" \
                "macos_login_window.swift:macos-login-window" \
                "macos_status_menu.swift:macos-status-menu"; do
    SWIFT_SOURCE="${AGENT_DIR}/${helper%%:*}"
    SWIFT_HELPER="${AGENT_DIR}/bin/${helper##*:}"
    if [[ -f "$SWIFT_SOURCE" ]] && command -v swiftc >/dev/null 2>&1; then
      if [[ ! -x "$SWIFT_HELPER" || "$SWIFT_SOURCE" -nt "$SWIFT_HELPER" ]]; then
        mkdir -p "${AGENT_DIR}/bin"
        if swiftc -o "$SWIFT_HELPER" "$SWIFT_SOURCE" -framework AppKit -framework Foundation >/dev/null 2>&1; then
          chmod +x "$SWIFT_HELPER"
        fi
      fi
    fi
  done
fi

has_tkinter() {
  local py="$1"
  "$py" - <<'PYEOF' >/dev/null 2>&1
import tkinter
PYEOF
}

pick_python() {
  if [[ -n "${PYTHON:-}" ]]; then
    printf '%s\n' "$PYTHON"
    return 0
  fi

  local candidate=""
  if [[ "$(uname -s)" == "Darwin" ]]; then
    for candidate in "$(command -v python3 || true)" /usr/bin/python3; do
      [[ -n "$candidate" && -x "$candidate" ]] || continue
      if has_tkinter "$candidate"; then
        printf '%s\n' "$candidate"
        return 0
      fi
    done
  fi

  candidate="$(command -v python3 || true)"
  [[ -n "$candidate" && -x "$candidate" ]] || {
    echo "error: no usable python3 found" >&2
    return 1
  }
  printf '%s\n' "$candidate"
}

PYTHON_BIN="$(pick_python)"
exec "$PYTHON_BIN" -m sterlings_idle_agent "$@"
