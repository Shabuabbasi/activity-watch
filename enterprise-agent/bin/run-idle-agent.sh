#!/bin/bash
# LaunchAgent wrapper: ensure PYTHONPATH is set before starting the idle agent.
set -euo pipefail
AGENT_DIR="/Users/sterlings/Desktop/activity-watch/activity-watch/enterprise-agent"
export PYTHONPATH="${AGENT_DIR}${PYTHONPATH:+:$PYTHONPATH}"
export PYTHONUNBUFFERED=1
cd "$AGENT_DIR"
exec /usr/bin/python3 -m sterlings_idle_agent "$@"
