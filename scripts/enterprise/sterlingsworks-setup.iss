; Sterlings Works — Windows employee agent installer (Inno Setup 6)
; Built from dist\activitywatch after `make package` on Windows.
;
; Usage (from repo root, after packaging):
;   set AW_VERSION=0.14.0
;   set BACKEND_URL=https://your-domain.example.com/api/events/ingest
;   "C:\Program Files (x86)\Inno Setup 6\ISCC.exe" scripts\enterprise\sterlingsworks-setup.iss
;
; BACKEND_URL is required — there is no built-in default. This intentionally
; fails the build instead of silently shipping installers pointed at a
; hardcoded/insecure endpoint.

#define MyAppName "Sterlings Works Agent"
#define MyAppVersion GetEnv('AW_VERSION')
#if MyAppVersion == ""
  #define MyAppVersion "0.14.0"
#endif
#define MyAppPublisher "Sterlings Works"
#define MyAppURL GetEnv('SUPPORT_URL')
#if MyAppURL == ""
  #define MyAppURL "https://example.com"
#endif
#define MyAppExeName "aw-qt.exe"
#define RootDir "..\.."
#define DistDir "..\..\dist"
#define BackendUrl GetEnv('BACKEND_URL')
#if BackendUrl == ""
  #error "BACKEND_URL environment variable is required and was not set. Set it to your HTTPS ingest endpoint before running ISCC, e.g. set BACKEND_URL=https://your-domain.example.com/api/events/ingest"
#endif

#pragma verboselevel 9

[Setup]
AppId={{A7C3E9F1-5B2D-4E8A-9C1F-3D6B8A0E4F72}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
DefaultDirName={localappdata}\SterlingsWorksAgent
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
OutputDir={#DistDir}
OutputBaseFilename=sterlingsworks-agent-setup
SetupIconFile="{#RootDir}\aw-qt\media\logo\logo.ico"
UninstallDisplayName={#MyAppName}
UninstallDisplayIcon={app}\{#MyAppExeName}
Compression=lzma
SolidCompression=yes
WizardStyle=modern
WizardImageStretch=no

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Tasks]
Name: "desktopicon"; Description: "Create a desktop icon"; GroupDescription: "Additional icons:"; Flags: checkedonce
Name: "StartMenuEntry"; Description: "Start ActivityWatch and Activity Check when Windows starts"; GroupDescription: "Windows Startup"; Flags: checkedonce

[Files]
Source: "{#DistDir}\activitywatch\aw-qt.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#DistDir}\activitywatch\sterlings-idle-agent.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#DistDir}\activitywatch\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "{#DistDir}\idle-agent.json"; DestDir: "{userappdata}\SterlingsWorks"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; Tasks: desktopicon
Name: "{userstartup}\{#MyAppName}"; Filename: "{app}\{#MyAppExeName}"; Tasks: StartMenuEntry
Name: "{userstartup}\Sterlings Works Activity Check"; Filename: "{app}\sterlings-idle-agent.exe"; Tasks: StartMenuEntry

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "Launch {#MyAppName}"; Flags: nowait postinstall skipifsilent
Filename: "{app}\sterlings-idle-agent.exe"; Flags: nowait

[UninstallRun]
Filename: "{sys}\taskkill.exe"; Parameters: "/F /IM sterlings-idle-agent.exe"; Flags: runhidden; RunOnceId: "StopIdleAgent"

[Code]
procedure WriteBackendConfig;
var
  ConfigDir, ConfigFile, Content: string;
begin
  ConfigDir := ExpandConstant('{userappdata}') + '\activitywatch\aw-server';
  ConfigFile := ConfigDir + '\aw-server.toml';
  ForceDirectories(ConfigDir);
  { Keep #13#10 at end of lines — a leading # is treated as ISPP directive. }
  Content :=
    '[server]' + #13#10 +
    'host = "localhost"' + #13#10 +
    'port = "5600"' + #13#10 +
    'storage = "peewee"' + #13#10 +
    'cors_origins = ""' + #13#10 +
    'backend_url = "{#BackendUrl}"' + #13#10 + #13#10 +
    '[server.custom_static]' + #13#10 + #13#10 +
    '[server-testing]' + #13#10 +
    'host = "localhost"' + #13#10 +
    'port = "5666"' + #13#10 +
    'storage = "peewee"' + #13#10 +
    'cors_origins = ""' + #13#10 +
    'backend_url = "{#BackendUrl}"' + #13#10 + #13#10 +
    '[server-testing.custom_static]' + #13#10;
  SaveStringToFile(ConfigFile, Content, False);
  Log('Wrote backend config: ' + ConfigFile);
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then
    WriteBackendConfig;
end;
