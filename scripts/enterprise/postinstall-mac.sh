#!/usr/bin/env bash
# Configure ActivityWatch on macOS to forward events to the Sterlings Works backend.
#
# Usage:
#   ./postinstall-mac.sh
#   BACKEND_URL=https://your-domain.com/api/events/ingest ./postinstall-mac.sh
#   ./postinstall-mac.sh https://your-domain.com/api/events/ingest
#
# After running: restart ActivityWatch / aw-server (or log out and back in if using Launch Agents).

set -euo pipefail

DEFAULT_BACKEND_URL="https://api-activity.sterlingstech.com/api/events/ingest"
BACKEND_URL="${1:-${BACKEND_URL:-$DEFAULT_BACKEND_URL}}"

# Strip trailing slash from base URLs if someone passes the site root by mistake.
if [[ "$BACKEND_URL" != */api/events/ingest ]]; then
  BACKEND_URL="${BACKEND_URL%/}/api/events/ingest"
fi

CONFIG_DIR="${HOME}/Library/Application Support/activitywatch/aw-server"
CONFIG_FILE="${CONFIG_DIR}/aw-server.toml"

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
echo "Next steps:"
echo "  1. Quit ActivityWatch / aw-server if it is running."
echo "  2. Start ActivityWatch (aw-qt) or: aw-server"
echo "  3. Grant Accessibility (and Screen Recording if prompted) under"
echo "     System Settings → Privacy & Security."
echo "  4. Confirm the device appears under Admin → Devices on the dashboard."
echo "  5. Assign the hostname to an employee."
