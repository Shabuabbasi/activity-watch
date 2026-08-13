# Build Sterlings Works / ActivityWatch packages for Windows (.zip + setup.exe).
#
# Run on Windows only (Git Bash / WSL with make, or native PowerShell + make via Git Bash).
# Mac packages must be built on macOS (see build-mac.sh).
#
# Prerequisites:
#   - Python 3.9–3.13
#   - Git + Git Bash (for `make`)
#   - Inno Setup 6  (https://jrsoftware.org/isinfo.php  or: choco install innosetup)
#
# Usage (from activity-watch repo root, in Git Bash):
#   ./scripts/enterprise/build-windows.ps1
#
# Or from PowerShell (opens the same flow via bash if available):
#   .\scripts\enterprise\build-windows.ps1
#   .\scripts\enterprise\build-windows.ps1 -BackendUrl "https://your-domain.com/api/events/ingest"

param(
    [string]$BackendUrl = "",
    [string]$AgentToken = "",
    [switch]$SkipSetup
)

$ErrorActionPreference = "Stop"

if (-not $BackendUrl -and $env:BACKEND_URL) {
    $BackendUrl = $env:BACKEND_URL
}
if (-not $BackendUrl) {
    throw "BackendUrl is required. Pass -BackendUrl `"https://your-domain.example.com/api/events/ingest`" or set `$env:BACKEND_URL. There is no default endpoint."
}

$Root = Resolve-Path (Join-Path $PSScriptRoot "..\..")
Set-Location $Root

Write-Host "==> Repo: $Root"

if ($IsWindows -eq $false -and $env:OS -notlike "*Windows*") {
    Write-Error "build-windows.ps1 must run on Windows. On a Mac, use GitHub Actions: workflow 'Enterprise Windows Agent'."
}

# Prefer Git Bash for make
$bash = $null
foreach ($candidate in @(
    "C:\Program Files\Git\bin\bash.exe",
    "C:\Program Files (x86)\Git\bin\bash.exe",
    (Get-Command bash -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source)
)) {
    if ($candidate -and (Test-Path $candidate)) {
        $bash = $candidate
        break
    }
}

if (-not $bash) {
    Write-Error "Git Bash not found. Install Git for Windows, then re-run."
}

Write-Host "==> Using bash: $bash"
Write-Host "==> BackendUrl: $BackendUrl"

$env:BACKEND_URL = $BackendUrl
$env:AGENT_TOKEN = $AgentToken
$env:SKIP_SERVER_RUST = if ($env:SKIP_SERVER_RUST) { $env:SKIP_SERVER_RUST } else { "true" }

$buildScript = @'
set -euo pipefail
cd "$(pwd)"

# Keep pip temp on the same drive as the venv (avoids WinError 17).
export TEMP="$(pwd)/.tmp"
export TMP="$TEMP"
export TMPDIR="$TEMP"
mkdir -p "$TEMP"
export PIP_CONSTRAINT="$(pwd)/scripts/enterprise/pip-constraints.txt"
export PIP_BUILD_CONSTRAINT="$PIP_CONSTRAINT"

# Install poetry on the base interpreter — NOT inside .venv.
# Poetry-in-venv loads charset-normalizer.pyd and Windows locks it, so later
# poetry install cannot replace/downgrade that package (WinError 5).
python -m pip install -U pip 'setuptools>=78.1.1,<81' wheel 'poetry>=1.8,<2' 'packaging>=24.1,<25' \
  || py -3 -m pip install -U pip 'setuptools>=78.1.1,<81' wheel 'poetry>=1.8,<2' 'packaging>=24.1,<25'
poetry config virtualenvs.create false

if [ ! -d .venv ]; then
  python -m venv .venv || py -3 -m venv .venv
fi
# shellcheck disable=SC1091
source .venv/Scripts/activate
echo "==> Python: $(python --version)"
echo "==> Poetry: $(command -v poetry) ($(poetry --version))"
git submodule update --init --recursive
# Do NOT install poetry into .venv
# Use python -m pip (bare `pip install -U pip` fails on Windows).
python -m pip install -U pip 'setuptools>=78.1.1,<81' wheel 'packaging>=24.1,<25'

export SKIP_SERVER_RUST="${SKIP_SERVER_RUST:-true}"
export SKIP_WEBUI="${SKIP_WEBUI:-true}"
mkdir -p aw-server/aw_server/static
if [ ! -f aw-server/aw_server/static/index.html ]; then
  echo '<html><body>ActivityWatch</body></html>' > aw-server/aw_server/static/index.html
fi
echo "==> make build (SKIP_SERVER_RUST=$SKIP_SERVER_RUST SKIP_WEBUI=$SKIP_WEBUI)"
make build SKIP_SERVER_RUST="$SKIP_SERVER_RUST" SKIP_WEBUI="$SKIP_WEBUI"
echo "==> make package"
make package SKIP_SERVER_RUST="$SKIP_SERVER_RUST" SKIP_WEBUI="$SKIP_WEBUI"
# Fallback if aw-server was skipped due to missing static during package
if [ ! -e dist/activitywatch/aw-server ]; then
  echo "==> Packaging aw-server fallback"
  (cd aw-server && pyinstaller aw-server.spec --clean --noconfirm)
  cp -R aw-server/dist/aw-server dist/activitywatch/aw-server
fi
echo "==> Packaging Windows Activity Check agent"
python -m pip install -U pyinstaller
rm -f dist/activitywatch/sterlings-idle-agent.exe
python -m PyInstaller \
  --clean --noconfirm --onefile --windowed \
  --name sterlings-idle-agent \
  --paths enterprise-agent \
  --distpath dist/activitywatch \
  --workpath .tmp/sterlings-idle-agent \
  --specpath .tmp \
  enterprise-agent/windows_entry.py
test -f dist/activitywatch/sterlings-idle-agent.exe
echo
echo "========================================"
echo "Windows package folder ready: dist/activitywatch"
ls -lh dist/ | head -40
echo "========================================"
'@

& $bash -lc $buildScript
if ($LASTEXITCODE -ne 0) {
    Write-Error "Build failed (exit $LASTEXITCODE)"
}

if (-not $SkipSetup) {
    $iscc = "C:\Program Files (x86)\Inno Setup 6\ISCC.exe"
    if (-not (Test-Path $iscc)) {
        Write-Warning "Inno Setup not found. Install with: choco install innosetup"
        Write-Warning "Zip package is still in dist\ — setup.exe was not built."
    } else {
        $version = & $bash -lc "bash scripts/package/getversion.sh --strip-v" 2>$null
        if (-not $version) { $version = "0.14.0" }
        $env:AW_VERSION = $version
        $env:BACKEND_URL = $BackendUrl
        $env:AGENT_TOKEN = $AgentToken
        $apiUrl = $BackendUrl.TrimEnd("/") -replace "/api/events/ingest$", ""
        $idleConfig = [ordered]@{
            apiUrl = $apiUrl
            awUrl = "http://localhost:5600"
            logLevel = "INFO"
        }
        if ($AgentToken) { $idleConfig["agentToken"] = $AgentToken }
        $idleConfigJson = $idleConfig | ConvertTo-Json
        [IO.File]::WriteAllText(
            (Join-Path $Root "dist\idle-agent.json"),
            $idleConfigJson,
            (New-Object Text.UTF8Encoding $false)
        )
        Write-Host "==> Building sterlingsworks-agent-setup.exe (BACKEND_URL=$BackendUrl)"
        & $iscc "scripts\enterprise\sterlingsworks-setup.iss"
        if ($LASTEXITCODE -ne 0) {
            Write-Error "Inno Setup failed (exit $LASTEXITCODE)"
        }
    }
}

Write-Host ""
Write-Host "Done. Distribute to Windows employees:"
Write-Host "  dist\sterlingsworks-agent-setup.exe"
Get-ChildItem dist\*.exe, dist\*.zip -ErrorAction SilentlyContinue | Format-Table Name, Length -AutoSize

