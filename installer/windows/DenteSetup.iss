; =============================================================================
; DENTE Dental CRM — Inno Setup 6 Script for Local Windows Distribution
; Target: Solo Doctor & Small Clinic (1-3 Chairs) Local Infrastructure
; =============================================================================

#define MyAppName "DENTE Dental CRM"
#define MyAppVersion "0.1.0"
#define MyAppPublisher "DENTE Medical Systems"
#define MyAppURL "https://dentecrm.ru"
#define MyAppExeName "DenteClinicServerSvc.exe"
#define MyServiceId "DenteClinicServerSvc"
#define AppGuid "{{A5F2D981-6C04-4F2A-98C3-DENTE0000001}}"

[Setup]
AppId={#AppGuid}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
AppUpdatesURL={#MyAppURL}
DefaultDirName={autopf}\DenteCRM
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
OutputDir=..\..\dist\installer
OutputBaseFilename=DenteSetup
UninstallDisplayIcon={app}\bin\icons\dente.svg
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=admin
ArchitecturesInstallIn64BitMode=x64compatible
CloseApplications=force
RestartApplications=no
DisableWelcomePage=no

[Languages]
Name: "russian"; MessagesFile: "compiler:Languages\Russian.isl"
Name: "english"; MessagesFile: "compiler:Default.isl"

[Dirs]
; Base application installation directories
Name: "{app}\bin"
Name: "{app}\bin\node"
Name: "{app}\bin\postgres"
Name: "{app}\bin\postgres\bin"
Name: "{app}\bin\icons"
Name: "{app}\server"
Name: "{app}\server\dist"
Name: "{app}\server\drizzle"
Name: "{app}\node_modules"
Name: "{app}\web"
Name: "{app}\scripts"

; Persistent ProgramData directory structure (Clinical data, TLS CA, PG18 & logs)
Name: "{commonappdata}\DenteCRM"
Name: "{commonappdata}\DenteCRM\lan-tls"
Name: "{commonappdata}\DenteCRM\pgdata"
Name: "{commonappdata}\DenteCRM\media-vault"
Name: "{commonappdata}\DenteCRM\warm-standby"
Name: "{commonappdata}\DenteCRM\backups"
Name: "{commonappdata}\DenteCRM\data"
Name: "{commonappdata}\DenteCRM\data\pg18"
Name: "{commonappdata}\DenteCRM\data\storage"
Name: "{commonappdata}\DenteCRM\data\storage\documents"
Name: "{commonappdata}\DenteCRM\data\storage\attachments"
Name: "{commonappdata}\DenteCRM\data\backups"
Name: "{commonappdata}\DenteCRM\logs"

[Files]
; Windows Service wrapper configuration and binary directly in {app}
Source: "DenteService.xml"; DestDir: "{app}"; DestName: "DenteClinicServerSvc.xml"; Flags: ignoreversion
Source: "bin\winsw\WinSW-x64.exe"; DestDir: "{app}"; DestName: "DenteClinicServerSvc.exe"; Flags: ignoreversion skipifsourcedoesntexist

; Portable Node.js LTS runtime
Source: "bin\node\*"; DestDir: "{app}\bin\node"; Flags: ignoreversion recursesubdirs createallsubdirs skipifsourcedoesntexist

; Portable PostgreSQL 18 database engine binaries
Source: "bin\postgres\*"; DestDir: "{app}\bin\postgres"; Flags: ignoreversion recursesubdirs createallsubdirs skipifsourcedoesntexist

; Production node_modules runtime dependencies
Source: "..\..\node_modules\*"; DestDir: "{app}\node_modules"; Flags: ignoreversion recursesubdirs createallsubdirs skipifsourcedoesntexist

; Compiled Fastify API backend and shared package
Source: "..\..\apps\api\dist\*"; DestDir: "{app}\server\dist"; Flags: ignoreversion recursesubdirs createallsubdirs skipifsourcedoesntexist
Source: "..\..\apps\api\drizzle\*"; DestDir: "{app}\server\drizzle"; Flags: ignoreversion recursesubdirs createallsubdirs skipifsourcedoesntexist
Source: "..\..\apps\api\package.json"; DestDir: "{app}\server"; Flags: ignoreversion skipifsourcedoesntexist
Source: "..\..\packages\shared\dist\*"; DestDir: "{app}\packages\shared\dist"; Flags: ignoreversion recursesubdirs createallsubdirs skipifsourcedoesntexist
Source: "..\..\packages\shared\package.json"; DestDir: "{app}\packages\shared"; Flags: ignoreversion skipifsourcedoesntexist

; Compiled React 19 SPA frontend
Source: "..\..\apps\web\dist\*"; DestDir: "{app}\web"; Flags: ignoreversion recursesubdirs createallsubdirs skipifsourcedoesntexist

; Operational scripts & Crash recovery engine
Source: "db-preflight.ps1"; DestDir: "{app}\scripts"; Flags: ignoreversion
Source: "Setup-DenteLanNetwork.ps1"; DestDir: "{app}\scripts"; Flags: ignoreversion
Source: "lan-tls-bootstrap.mjs"; DestDir: "{app}\scripts"; Flags: ignoreversion
Source: "service-bootstrap.mjs"; DestDir: "{app}\scripts"; Flags: ignoreversion
Source: "service-runner.cmd"; DestDir: "{app}\scripts"; Flags: ignoreversion
Source: "open-dente.cmd"; DestDir: "{app}\scripts"; Flags: ignoreversion
Source: "manage-service.cmd"; DestDir: "{app}\scripts"; Flags: ignoreversion
Source: "DenteTray.ps1"; DestDir: "{app}\scripts"; Flags: ignoreversion
Source: "DenteTray.vbs"; DestDir: "{app}\scripts"; Flags: ignoreversion

; Visual identity assets
Source: "..\..\apps\web\public\icon.svg"; DestDir: "{app}\bin\icons"; DestName: "dente.svg"; Flags: ignoreversion skipifsourcedoesntexist

[Icons]
; Desktop shortcut for doctor / receptionist
Name: "{autodesktop}\{#MyAppName}"; Filename: "{app}\scripts\open-dente.cmd"; WorkingDir: "{app}\scripts"; Comment: "Открыть рабочее место DENTE Dental CRM"

; Start menu shortcuts
Name: "{group}\{#MyAppName}"; Filename: "{app}\scripts\open-dente.cmd"; WorkingDir: "{app}\scripts"
Name: "{group}\Управление службой DENTE"; Filename: "{app}\scripts\manage-service.cmd"; WorkingDir: "{app}\scripts"
Name: "{group}\Журналы сервера (Logs)"; Filename: "{commonappdata}\DenteCRM\logs"
Name: "{group}\Папка данных и снимков"; Filename: "{commonappdata}\DenteCRM\data"
Name: "{group}\Удалить {#MyAppName}"; Filename: "{uninstallexe}"

; User startup tray monitor (silently started upon Windows logon)
Name: "{userstartup}\DENTE CRM Tray Monitor"; Filename: "{app}\scripts\DenteTray.vbs"; WorkingDir: "{app}\scripts"

[Run]
; 1. Configure clinic LAN network adapter (Public -> Private), Firewall HTTPS :4443 (block :5432), Defender Exclusions
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\scripts\Setup-DenteLanNetwork.ps1"" -DataRoot ""{commonappdata}\DenteCRM"" -InstallDir ""{app}"""; StatusMsg: "Настройка брандмауэра Windows (HTTPS :4443), профиля сети и исключений Defender..."; Flags: runhidden

; 2. Execute DB preflight check (post-blackout lock recovery, 5432/5438 port check, cluster init)
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\scripts\db-preflight.ps1"" -DataDir ""{commonappdata}\DenteCRM\data\pg18"" -EnvFile ""{commonappdata}\DenteCRM\dente.env"" -StartPostgres"; StatusMsg: "Инициализация и предстартовая проверка PostgreSQL 18..."; Flags: runhidden

; 3. Register WinSW Windows Service (Session 0 Automatic)
Filename: "{app}\DenteClinicServerSvc.exe"; Parameters: "install"; StatusMsg: "Регистрация службы {#MyServiceId} в Windows..."; Flags: runhidden

; 4. Start WinSW Windows Service (generates Local Root CA if missing and binds HTTPS :4443)
Filename: "{app}\DenteClinicServerSvc.exe"; Parameters: "start"; StatusMsg: "Запуск службы {#MyServiceId}..."; Flags: runhidden

; 5. Ensure Local Root CA is imported into Trusted Root store after first service start
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\scripts\Setup-DenteLanNetwork.ps1"" -ImportCaOnly -DataRoot ""{commonappdata}\DenteCRM"""; StatusMsg: "Импорт локального корневого сертификата клиники (Trusted Root CA)..."; Flags: runhidden

; 6. Launch Tray Monitor
Filename: "{app}\scripts\DenteTray.vbs"; Description: "Запустить монитор DENTE в системном трее"; Flags: postinstall nowait runhidden

; 7. Open Web Application in default browser
Filename: "{app}\scripts\open-dente.cmd"; Description: "Открыть DENTE CRM в браузере"; Flags: postinstall nowait skipifsilent unchecked

[UninstallRun]
; 1. Stop Windows Service
Filename: "{app}\DenteClinicServerSvc.exe"; Parameters: "stop"; Flags: runhidden
; 2. Uninstall Windows Service
Filename: "{app}\DenteClinicServerSvc.exe"; Parameters: "uninstall"; Flags: runhidden
; 3. Terminate tray monitor
Filename: "taskkill.exe"; Parameters: "/F /IM powershell.exe /FI ""WINDOWTITLE eq DenteTray*"""; Flags: runhidden

[Code]
function InitializeSetup(): Boolean;
var
  ResultCode: Integer;
begin
  Result := True;
  // Stop current and legacy service names before upgrade
  Exec('net.exe', 'stop DenteClinicServerSvc', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Exec('net.exe', 'stop DenteCRMService', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Exec('sc.exe', 'delete DenteCRMService', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Exec('net.exe', 'stop DenteService', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
end;

function GenerateRandomSecretsFile(const TempFilePath: String): Boolean;
var
  EscapedPath: String;
  PsArgs: String;
  ResultCode: Integer;
begin
  EscapedPath := TempFilePath;
  StringChangeEx(EscapedPath, '''', '''''', True);
  PsArgs :=
    '-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "' +
    '$ErrorActionPreference = ''Stop''; ' +
    '$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create(); ' +
    'try { ' +
    '  $sizes = @(24, 32, 32, 24, 24, 24, 24); ' +
    '  $lines = foreach ($n in $sizes) { ' +
    '    $buf = New-Object byte[] $n; ' +
    '    $rng.GetBytes($buf); ' +
    '    [System.BitConverter]::ToString($buf).Replace(''-'', '''').ToLowerInvariant() ' +
    '  }; ' +
    '  $utf8NoBom = New-Object System.Text.UTF8Encoding($false); ' +
    '  [System.IO.File]::WriteAllLines(''' + EscapedPath + ''', $lines, $utf8NoBom); ' +
    '} finally { $rng.Dispose() }"';
  Result := Exec('powershell.exe', PsArgs, '', SW_HIDE, ewWaitUntilTerminated, ResultCode) and (ResultCode = 0);
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  EnvPath: String;
  TempSecretsPath: String;
  SecretLines: TArrayOfString;
  PgPassword: String;
  SecretKey: String;
  EncryptionKey: String;
  SettingsAdminSecret: String;
  ClinicalAdminSecret: String;
  ScheduleAdminSecret: String;
  WebhookSecret: String;
  EnvContent: String;
  AclResultCode: Integer;
  Idx: Integer;
begin
  if CurStep = ssPostInstall then
  begin
    EnvPath := ExpandConstant('{commonappdata}\DenteCRM\dente.env');
    if not FileExists(EnvPath) then
    begin
      TempSecretsPath := ExpandConstant('{tmp}\dente_env_secrets.tmp');
      try
        if not GenerateRandomSecretsFile(TempSecretsPath) then
        begin
          RaiseException('Не удалось сгенерировать криптостойкие ключи для dente.env (CSPRNG PowerShell).');
        end;
        if not LoadStringsFromFile(TempSecretsPath, SecretLines) then
        begin
          RaiseException('Не удалось прочитать сгенерированные ключи для dente.env.');
        end;
        if GetArrayLength(SecretLines) <> 7 then
        begin
          RaiseException('Некорректное количество сгенерированных ключей для dente.env.');
        end;
        for Idx := 0 to 6 do
        begin
          if Length(Trim(SecretLines[Idx])) < 48 then
          begin
            RaiseException('Недостаточная длина криптостойкого ключа для dente.env.');
          end;
        end;

        PgPassword := Trim(SecretLines[0]);
        SecretKey := 'sec_' + Trim(SecretLines[1]);
        EncryptionKey := Trim(SecretLines[2]);
        SettingsAdminSecret := 'set_' + Trim(SecretLines[3]);
        ClinicalAdminSecret := 'cli_' + Trim(SecretLines[4]);
        ScheduleAdminSecret := 'sch_' + Trim(SecretLines[5]);
        WebhookSecret := 'whk_' + Trim(SecretLines[6]);
      finally
        if FileExists(TempSecretsPath) then
        begin
          DeleteFile(TempSecretsPath);
        end;
      end;

      EnvContent :=
        'NODE_ENV=production' + #13#10 +
        'DENTE_NODE_ROLE=server_host' + #13#10 +
        'API_HOST=0.0.0.0' + #13#10 +
        'PORT=4443' + #13#10 +
        'API_PORT=4443' + #13#10 +
        'DENTE_LAN_HTTPS_ENABLED=1' + #13#10 +
        'DENTE_LAN_HTTPS_PORT=4443' + #13#10 +
        'DENTE_PG_HOST=127.0.0.1' + #13#10 +
        'WEB_ORIGIN=https://dente.local:4443,https://localhost:4443,https://127.0.0.1:4443' + #13#10 +
        'POSTGRES_USER=dental' + #13#10 +
        'POSTGRES_PASSWORD=' + PgPassword + #13#10 +
        'POSTGRES_DB=dental_crm' + #13#10 +
        'POSTGRES_PORT=5432' + #13#10 +
        'PGPORT=5432' + #13#10 +
        'DATABASE_URL=postgres://dental:' + PgPassword + '@127.0.0.1:5432/dental_crm' + #13#10 +
        'AUTH_TOKEN_SECRET=' + SecretKey + #13#10 +
        'CLINIC_ENCRYPTION_KEY=' + EncryptionKey + #13#10 +
        'DENTE_SETTINGS_ADMIN_SECRET=' + SettingsAdminSecret + #13#10 +
        'DENTE_CLINICAL_ADMIN_SECRET=' + ClinicalAdminSecret + #13#10 +
        'DENTE_SCHEDULE_ADMIN_SECRET=' + ScheduleAdminSecret + #13#10 +
        'DENTE_WEBHOOK_SECRET=' + WebhookSecret + #13#10 +
        'DENTE_CONFIG_DIR=' + ExpandConstant('{commonappdata}\DenteCRM') + #13#10 +
        'DENTE_DATA_DIR=' + ExpandConstant('{commonappdata}\DenteCRM\data') + #13#10 +
        'DENTE_LAN_TLS_CERT_PATH=' + ExpandConstant('{commonappdata}\DenteCRM\lan-tls\leaf-cert.pem') + #13#10 +
        'DENTE_LAN_TLS_KEY_PATH=' + ExpandConstant('{commonappdata}\DenteCRM\lan-tls\leaf-key.pem') + #13#10 +
        'DENTE_LAN_CA_CERT_PATH=' + ExpandConstant('{commonappdata}\DenteCRM\lan-tls\ca-cert.pem') + #13#10 +
        'DOCUMENT_STORAGE_PATH=' + ExpandConstant('{commonappdata}\DenteCRM\data\storage\documents') + #13#10 +
        'ATTACHMENT_STORAGE_PATH=' + ExpandConstant('{commonappdata}\DenteCRM\data\storage\attachments') + #13#10 +
        'MEDIA_VAULT_PATH=' + ExpandConstant('{commonappdata}\DenteCRM\media-vault') + #13#10;

      if not SaveStringToFile(EnvPath, EnvContent, False) then
      begin
        RaiseException('Не удалось сохранить файл конфигурации dente.env.');
      end;
      // Restrict dente.env ACL to SYSTEM (S-1-5-18) and Administrators (S-1-5-32-544)
      if not Exec('icacls.exe', '"' + EnvPath + '" /inheritance:r /grant:r "*S-1-5-18:(F)" "*S-1-5-32-544:(F)"', '', SW_HIDE, ewWaitUntilTerminated, AclResultCode) or (AclResultCode <> 0) then
      begin
        Log('Не удалось ограничить ACL для dente.env (icacls exit code: ' + IntToStr(AclResultCode) + ')');
      end;
    end;
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  DataPath: String;
begin
  if CurUninstallStep = usPostUninstall then
  begin
    DataPath := ExpandConstant('{commonappdata}\DenteCRM\data');
    if DirExists(DataPath) then
    begin
      // Protect patient clinical records and financial data from accidental deletion
      if MsgBox('Сохранить базу данных пациентов и снимки (ProgramData\DenteCRM\data)?' + #13#10 +
                'Выберите ДА, чтобы сохранить медицинские данные для последующего использования.',
                mbConfirmation, MB_YESNO) = IDNO then
      begin
        DelTree(ExpandConstant('{commonappdata}\DenteCRM'), True, True, True);
      end;
    end;
  end;
end;
