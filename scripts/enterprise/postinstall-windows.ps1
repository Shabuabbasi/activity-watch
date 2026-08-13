# Configure ActivityWatch on Windows to forward events to the Sterlings Works backend.
#
# Usage (PowerShell):
#   .\postinstall-windows.ps1
#   .\postinstall-windows.ps1 -BackendUrl "https://your-domain.com/api/events/ingest"
#   .\postinstall-windows.ps1 -BackendUrl "https://your-domain.com/api/events/ingest" -AgentToken "..."
#   $env:BACKEND_URL = "https://your-domain.com/api/events/ingest"; .\postinstall-windows.ps1
#
# After running: restart ActivityWatch (aw-qt) or reboot.

param(
    [string]$BackendUrl = "",
    [string]$AgentToken = ""
)

$ErrorActionPreference = "Stop"

if (-not $BackendUrl -and $env:BACKEND_URL) {
    $BackendUrl = $env:BACKEND_URL
}
if (-not $BackendUrl) {
    throw "BackendUrl is required. Pass -BackendUrl `"https://your-domain.example.com/api/events/ingest`" or set `$env:BACKEND_URL. There is no default endpoint."
}
if (-not $AgentToken -and $env:AGENT_TOKEN) {
    $AgentToken = $env:AGENT_TOKEN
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

$apiUrl = $BackendUrl -replace "/api/events/ingest$", ""
$idleConfigDir = Join-Path $env:APPDATA "SterlingsWorks"
$idleConfigFile = Join-Path $idleConfigDir "idle-agent.json"
$idleConfig = [ordered]@{
    apiUrl = $apiUrl
    awUrl = "http://localhost:5600"
    logLevel = "INFO"
}
if ($AgentToken) {
    $idleConfig["agentToken"] = $AgentToken
}
New-Item -ItemType Directory -Force -Path $idleConfigDir | Out-Null
$idleConfigJson = $idleConfig | ConvertTo-Json
[IO.File]::WriteAllText(
    $idleConfigFile,
    $idleConfigJson,
    (New-Object Text.UTF8Encoding $false)
)

$idleAgent = Join-Path $env:LOCALAPPDATA "SterlingsWorksAgent\sterlings-idle-agent.exe"
if (Test-Path $idleAgent) {
    $startupDir = [Environment]::GetFolderPath("Startup")
    $shortcutPath = Join-Path $startupDir "Sterlings Works Activity Check.lnk"
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($shortcutPath)
    $shortcut.TargetPath = $idleAgent
    $shortcut.WorkingDirectory = Split-Path $idleAgent
    $shortcut.Save()

    if (-not (Get-Process "sterlings-idle-agent" -ErrorAction SilentlyContinue)) {
        Start-Process -FilePath $idleAgent
    }
} else {
    Write-Warning "Activity Check executable not found at $idleAgent. Install the latest Windows setup.exe first."
}

Write-Host "Wrote: $configFile"
Write-Host "backend_url = $BackendUrl"
Write-Host "Wrote: $idleConfigFile"
Write-Host "Activity Check API = $apiUrl"
Write-Host ""
Write-Host "Next steps:"
Write-Host "  1. Quit ActivityWatch if it is running."
Write-Host "  2. Start ActivityWatch (aw-qt.exe) from the Start Menu."
Write-Host "  3. Activity Check starts automatically when Windows starts."
Write-Host "  4. Confirm the device appears under Admin → Devices on the dashboard."
Write-Host "  5. Assign the hostname to an employee."
