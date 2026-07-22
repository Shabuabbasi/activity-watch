# Configure ActivityWatch on Windows to forward events to the Sterlings Works backend.
#
# Usage (PowerShell):
#   .\postinstall-windows.ps1
#   .\postinstall-windows.ps1 -BackendUrl "https://your-domain.com/api/events/ingest"
#   $env:BACKEND_URL = "https://your-domain.com/api/events/ingest"; .\postinstall-windows.ps1
#
# After running: restart ActivityWatch (aw-qt) or reboot.

param(
    [string]$BackendUrl = ""
)

$ErrorActionPreference = "Stop"

$DefaultBackendUrl = "http://208.110.71.151/api/events/ingest"

if (-not $BackendUrl) {
    if ($env:BACKEND_URL) {
        $BackendUrl = $env:BACKEND_URL
    } else {
        $BackendUrl = $DefaultBackendUrl
    }
}

$BackendUrl = $BackendUrl.TrimEnd("/")
if (-not $BackendUrl.EndsWith("/api/events/ingest")) {
    $BackendUrl = "$BackendUrl/api/events/ingest"
}

$configDir = Join-Path $env:APPDATA "activitywatch\aw-server"
$configFile = Join-Path $configDir "aw-server.toml"

New-Item -ItemType Directory -Force -Path $configDir | Out-Null

$toml = @"
[server]
host = "localhost"
port = "5600"
storage = "peewee"
cors_origins = ""
backend_url = "$BackendUrl"

[server.custom_static]

[server-testing]
host = "localhost"
port = "5666"
storage = "peewee"
cors_origins = ""
backend_url = "$BackendUrl"

[server-testing.custom_static]
"@

Set-Content -Path $configFile -Value $toml -Encoding UTF8

Write-Host "Wrote: $configFile"
Write-Host "backend_url = $BackendUrl"
Write-Host ""
Write-Host "Next steps:"
Write-Host "  1. Quit ActivityWatch if it is running."
Write-Host "  2. Start ActivityWatch (aw-qt.exe) from the Start Menu."
Write-Host "  3. Optionally enable 'Start when Windows starts' during install."
Write-Host "  4. Confirm the device appears under Admin → Devices on the dashboard."
Write-Host "  5. Assign the hostname to an employee."
