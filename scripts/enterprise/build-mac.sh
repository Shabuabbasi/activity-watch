#!/usr/bin/env bash
# Build Sterlings Works / ActivityWatch packages for macOS (.zip + .dmg).
#
# Run on a Mac only. Windows installers must be built on Windows
# (see build-windows.ps1).
#
# Usage (from activity-watch repo root):
#   ./scripts/enterprise/build-mac.sh
#   SKIP_DMG=1 ./scripts/enterprise/build-mac.sh   # zip only, faster
#
# Optional:
#   BACKEND_URL=https://your-domain.com/api/events/ingest ./scripts/enterprise/build-mac.sh
#   → also runs postinstall-mac.sh after packaging so this machine is configured.

set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

echo "==> Repo: $ROOT"
echo "==> Arch: $(uname -m)"

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "ERROR: build-mac.sh must run on macOS."
  exit 1
fi

if [[ ! -d .venv ]]; then
  echo "==> Creating .venv"
  python3 -m venv .venv
fi

# shellcheck disable=SC1091
source .venv/bin/activate
echo "==> Python: $(python --version)"

echo "==> Ensuring submodules"
git submodule update --init --recursive

echo "==> Installing build tooling"
# Poetry 2.x needs packaging.licenses; AW lockfiles pin older packaging — use Poetry 1.8.
pip install -U pip 'setuptools>=78.1.1,<81' wheel 'poetry>=1.8,<2' 'packaging>=24.1,<25'
export PATH="$(python -c 'import sys; print(sys.prefix)')/bin:$PATH"
export PIP_CONSTRAINT="$ROOT/scripts/enterprise/pip-constraints.txt"
export PIP_BUILD_CONSTRAINT="$PIP_CONSTRAINT"
# Install module deps into the active venv (ActivityWatch-style single-env build).
poetry config virtualenvs.create false --local 2>/dev/null || true
echo "==> Poetry: $(command -v poetry) ($(poetry --version 2>/dev/null || echo missing))"
echo "==> packaging: $(python -c 'import packaging; print(packaging.__version__)')"

# Python aw-server (with enterprise forwarder) is enough; Rust server is optional and slow.
export SKIP_SERVER_RUST="${SKIP_SERVER_RUST:-true}"

echo "==> make build (SKIP_SERVER_RUST=$SKIP_SERVER_RUST — this can take a while)"
make build

echo "==> make package (zip)"
make package

if [[ "${SKIP_DMG:-0}" != "1" ]]; then
  echo "==> Building .app + .dmg"
  make dist/ActivityWatch.app
  make dist/ActivityWatch.dmg
fi

echo
echo "========================================"
echo "Mac build finished. Artifacts in dist/:"
ls -lh dist/*.{zip,dmg,app} 2>/dev/null || ls -lh dist/ | head -40
echo "========================================"
echo
echo "Give employees: dist/ActivityWatch.dmg (or the macos *.zip)"
echo "Then have them run: scripts/enterprise/postinstall-mac.sh"
echo "  (or bake backend_url into aw-server before building)"

if [[ -n "${BACKEND_URL:-}" ]]; then
  echo
  echo "==> Configuring this Mac with BACKEND_URL=$BACKEND_URL"
  "$ROOT/scripts/enterprise/postinstall-mac.sh" "$BACKEND_URL"
fi
