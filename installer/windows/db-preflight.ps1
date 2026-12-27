<#
.SYNOPSIS
    DENTE Dental CRM — PostgreSQL 18 Preflight & Crash Recovery Engine
.DESCRIPTION
    Blackout postmaster.pid cleanup, port 5432->5438 collision resolution,
    dente.env CSPRNG credential sync, scram-sha-256 initdb, and PG startup.
#>
[CmdletBinding()]
param(
    [string]$DataDir, [string]$EnvFile, [string]$PgBinDir,
    [int]$DefaultPort = 5432, [int]$FallbackPort = 5438,
    [string]$LogFile, [string]$NodeBin, [switch]$StartPostgres
)
Set-StrictMode -Off
$ErrorActionPreference = "Continue"

$scriptRoot = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }

function Find-FirstPath {
    param([string[]]$Candidates, [string]$MustContain, [switch]$RequireDir)
    foreach ($cand in $Candidates) {
        if (-not $cand -or -not (Test-Path $cand)) { continue }
        if ($MustContain -and -not (Test-Path (Join-Path $cand $MustContain))) { continue }
        if ($RequireDir -and -not ((Get-Item $cand) -is [System.IO.DirectoryInfo])) { continue }
        return (Resolve-Path $cand).Path
    }
    return $null
}

if (-not $DataDir) {
    $pgCands = @("$env:ProgramData\DenteCRM\pgdata", "$env:ProgramData\DenteCRM\data\pg18", "$env:ProgramData\DenteCRM\data", (Join-Path $scriptRoot "..\..\.data\pg18"), (Join-Path $scriptRoot "..\..\..\.data\pg18"))
    $DataDir = Find-FirstPath -Candidates $pgCands -MustContain "PG_VERSION"
    if (-not $DataDir) { $DataDir = Find-FirstPath -Candidates $pgCands }
    if (-not $DataDir) { $DataDir = "$env:ProgramData\DenteCRM\data\pg18" }
}
if (-not $EnvFile) {
    $EnvFile = Find-FirstPath -Candidates @("$env:ProgramData\DenteCRM\dente.env", (Join-Path $scriptRoot "..\..\.env"), (Join-Path $scriptRoot "..\..\..\.env"))
    if (-not $EnvFile) { $EnvFile = "$env:ProgramData\DenteCRM\dente.env" }
}
if (-not $PgBinDir) {
    $PgBinDir = Find-FirstPath -Candidates @(
        (Join-Path $scriptRoot "..\bin\postgres\bin"), (Join-Path $scriptRoot "..\bin\postgres"),
        "$env:ProgramFiles\DenteCRM\bin\postgres\bin",
        (Join-Path $scriptRoot "..\..\node_modules\@embedded-postgres\windows-x64\native\bin"),
        (Join-Path $scriptRoot "..\..\..\node_modules\@embedded-postgres\windows-x64\native\bin")
    ) -MustContain "postgres.exe"
}
if (-not $NodeBin) {
    $nodeCands = @((Join-Path $scriptRoot "..\bin\node\node.exe"), (Join-Path $scriptRoot "..\bin\node"), "$env:ProgramFiles\DenteCRM\bin\node\node.exe", (Join-Path $scriptRoot "..\..\bin\node\node.exe"), (Get-Command node.exe -ErrorAction SilentlyContinue).Source)
    foreach ($cand in $nodeCands) {
        if (-not $cand -or -not (Test-Path $cand)) { continue }
        if ((Get-Item $cand) -is [System.IO.DirectoryInfo]) {
            $exe = Join-Path $cand "node.exe"
            if (Test-Path $exe) { $NodeBin = (Resolve-Path $exe).Path; break }
        } else { $NodeBin = (Resolve-Path $cand).Path; break }
    }
}
if (-not $LogFile) {
    $logDir = "$env:ProgramData\DenteCRM\logs"
    if (-not (Test-Path $logDir)) { try { New-Item -ItemType Directory -Path $logDir -Force -ErrorAction SilentlyContinue | Out-Null } catch { Write-Warning "Unable to create log directory '$logDir': $($_.Exception.Message)" } }
    if (Test-Path $logDir) { $LogFile = Join-Path $logDir "db-preflight.log" }
}

function Write-PreflightLog {
    param([Parameter(Mandatory = $true)][string]$Message, [ValidateSet("INFO", "WARN", "ERROR", "DEBUG")][string]$Level = "INFO")
    $logLine = "[$((Get-Date).ToString('yyyy-MM-dd HH:mm:ss.fff'))] [PREFLIGHT] [$Level] $Message"
    switch ($Level) {
        "INFO"  { Write-Host $logLine -ForegroundColor Green }
        "WARN"  { Write-Host $logLine -ForegroundColor Yellow }
        "ERROR" { Write-Host $logLine -ForegroundColor Red }
        "DEBUG" { Write-Host $logLine -ForegroundColor Gray }
    }
    if ($LogFile) { try { Add-Content -Path $LogFile -Value $logLine -Encoding UTF8 -ErrorAction SilentlyContinue } catch { Write-Warning "Unable to append log '$LogFile': $($_.Exception.Message)" } }
}

Write-PreflightLog "=== Starting DENTE CRM Database Preflight Audit ==="
Write-PreflightLog "Data Directory : $DataDir"
Write-PreflightLog "Env File       : $EnvFile"
Write-PreflightLog "Postgres Bin   : $(if ($PgBinDir) { $PgBinDir } else { 'PATH' })"
Write-PreflightLog "Node Bin       : $(if ($NodeBin) { $NodeBin } else { 'PATH' })"

if (-not (Test-Path $DataDir)) {
    try { New-Item -ItemType Directory -Path $DataDir -Force | Out-Null }
    catch { Write-PreflightLog "Failed to create data directory '$DataDir': $($_.Exception.Message)" "ERROR"; exit 1 }
}

# 2. Blackout crash recovery: purge stale/recycled postmaster.pid without touching foreign processes
$pidFilePath = Join-Path $DataDir "postmaster.pid"
if (Test-Path $pidFilePath) {
    $isStaleLock = $false
    $recordedPid = $null
    try {
        $pidContent = Get-Content -Path $pidFilePath -ErrorAction Stop
        if ($pidContent -and $pidContent.Count -ge 1 -and $pidContent[0].Trim() -match '^\d+$') { $recordedPid = [int]$pidContent[0].Trim() }
    } catch { $isStaleLock = $true }
    if ($recordedPid -and $recordedPid -gt 0) {
        $activeProc = Get-Process -Id $recordedPid -ErrorAction SilentlyContinue
        if ($null -eq $activeProc) {
            Write-PreflightLog "PID $recordedPid missing; postmaster.pid is STALE." "WARN"; $isStaleLock = $true
        } elseif ($activeProc.ProcessName.ToLower() -notlike "*postgres*") {
            Write-PreflightLog "PID $recordedPid belongs to '$($activeProc.ProcessName)' (recycled). Removing stale lock only." "WARN"; $isStaleLock = $true
        } else { Write-PreflightLog "Active postgres.exe verified (PID $recordedPid)." "INFO" }
    } else { $isStaleLock = $true }
    if ($isStaleLock) {
        try { Remove-Item -Path $pidFilePath -Force -ErrorAction Stop; Write-PreflightLog "Purged stale postmaster.pid." "INFO" }
        catch { Write-PreflightLog "Failed to purge postmaster.pid: $($_.Exception.Message)" "ERROR"; exit 1 }
    }
} else { Write-PreflightLog "No postmaster.pid found. Clean shutdown state verified." "INFO" }

# 3. Port occupancy & collision audit (5432 -> 5438)
function Test-PortListening {
    param([int]$Port)
    try {
        $tcpConn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
        if ($tcpConn) {
            $owningPid = if ($tcpConn -is [array]) { $tcpConn[0].OwningProcess } else { $tcpConn.OwningProcess }
            return @{ IsListening = $true; OwningProcess = $owningPid; Source = "Get-NetTCPConnection" }
        }
    } catch { Write-PreflightLog "Get-NetTCPConnection probe skipped for port ${Port}: $($_.Exception.Message)" "DEBUG" }
    try {
        $netstatLines = cmd /c "netstat -ano | findstr :$Port" 2>$null
        foreach ($line in ($netstatLines -split "\r?\n")) {
            if ($line.Trim() -match "(?i)TCP\s+\S*:$Port\s+\S+\s+LISTENING\s+(\d+)") {
                return @{ IsListening = $true; OwningProcess = [int]$matches[1]; Source = "netstat" }
            }
        }
    } catch { Write-PreflightLog "netstat probe skipped for port ${Port}: $($_.Exception.Message)" "DEBUG" }
    try {
        $tcpClient = New-Object System.Net.Sockets.TcpClient
        $async = $tcpClient.BeginConnect("127.0.0.1", $Port, $null, $null)
        if ($async.AsyncWaitHandle.WaitOne(600, $false)) { $tcpClient.EndConnect($async); $tcpClient.Close(); return @{ IsListening = $true; OwningProcess = $null; Source = "TcpClient" } }
        $tcpClient.Close()
    } catch { Write-PreflightLog "TcpClient probe skipped for port ${Port}: $($_.Exception.Message)" "DEBUG" }
    return @{ IsListening = $false; OwningProcess = $null; Source = "None" }
}

$activePort = $DefaultPort
$portCheck = Test-PortListening -Port $DefaultPort
if ($portCheck.IsListening) {
    $isOwnProcess = $false
    if ($portCheck.OwningProcess) {
        $occupyingProc = Get-Process -Id $portCheck.OwningProcess -ErrorAction SilentlyContinue
        if ($occupyingProc -and $occupyingProc.ProcessName.ToLower() -like "*postgres*" -and $PgBinDir -and $occupyingProc.Path -and $occupyingProc.Path.StartsWith($PgBinDir, [System.StringComparison]::OrdinalIgnoreCase)) {
            $isOwnProcess = $true
        }
    }
    if (-not $isOwnProcess) {
        Write-PreflightLog "Port $DefaultPort occupied by external process. Switching to fallback port $FallbackPort..." "WARN"
        $targetPort = $FallbackPort
        if ((Test-PortListening -Port $targetPort).IsListening) {
            $foundFree = $false
            foreach ($cand in (5439..5450)) {
                if (-not (Test-PortListening -Port $cand).IsListening) { $targetPort = $cand; $foundFree = $true; break }
            }
            if (-not $foundFree) { Write-PreflightLog "FATAL: No free port in fallback range 5438-5450!" "ERROR"; exit 1 }
        }
        $activePort = $targetPort
        Write-PreflightLog "Activating collision switch: port $targetPort." "WARN"
    }
} else { Write-PreflightLog "Default port $DefaultPort is free." "INFO" }

# 4. Sync postgresql.conf & dente.env with CSPRNG password (never hardcoded)
function Sync-PostgresConf {
    param([string]$ConfigDir, [int]$Port)
    $confFile = Join-Path $ConfigDir "postgresql.conf"
    if (-not (Test-Path $confFile)) { return }
    $content = Get-Content -Path $confFile -Raw -Encoding UTF8 -ErrorAction SilentlyContinue
    if (-not $content) { return }
    $content = if ($content -match "(?m)^\s*port\s*=\s*\d+") { $content -replace "(?m)^\s*port\s*=\s*\d+", "port = $Port" } else { "$content`r`nport = $Port`r`n" }
    $content = if ($content -match "(?m)^\s*listen_addresses\s*=") { $content -replace "(?m)^\s*listen_addresses\s*=.*$", "listen_addresses = '127.0.0.1'" } else { "$content`r`nlisten_addresses = '127.0.0.1'`r`n" }
    [System.IO.File]::WriteAllText($confFile, $content, (New-Object System.Text.UTF8Encoding($false)))
    Write-PreflightLog "Updated postgresql.conf: port=$Port, listen_addresses='127.0.0.1'" "INFO"
}

function New-CsprngHexSecret {
    param([int]$ByteLength = 24)
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $buf = New-Object byte[] $ByteLength
        $rng.GetBytes($buf)
        return ([System.BitConverter]::ToString($buf).Replace("-", "").ToLowerInvariant())
    } finally {
        $rng.Dispose()
    }
}

function Read-DenteEnvMap {
    param([string]$Path)
    $map = @{}
    if (-not $Path -or -not (Test-Path $Path)) {
        return $map
    }
    $raw = [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8)
    foreach ($line in ($raw -split "\r?\n")) {
        $trimmed = $line.Trim()
        if (-not $trimmed -or $trimmed.StartsWith("#")) { continue }
        $eqIdx = $trimmed.IndexOf("=")
        if ($eqIdx -gt 0) {
            $key = $trimmed.Substring(0, $eqIdx).Trim()
            $val = $trimmed.Substring($eqIdx + 1).Trim()
            if (($val.StartsWith('"') -and $val.EndsWith('"')) -or ($val.StartsWith("'") -and $val.EndsWith("'"))) {
                if ($val.Length -ge 2) { $val = $val.Substring(1, $val.Length - 2) }
            }
            $map[$key] = $val
        }
    }
    return $map
}

function Get-PasswordFromDatabaseUrl {
    param([string]$DatabaseUrl)
    if (-not $DatabaseUrl) { return $null }
    try {
        $uri = [System.Uri]$DatabaseUrl
        if ($uri.UserInfo) {
            $parts = $uri.UserInfo.Split(":", 2)
            if ($parts.Length -eq 2 -and $parts[1]) {
                return [System.Uri]::UnescapeDataString($parts[1])
            }
        }
    } catch {
        Write-PreflightLog "Unable to parse DATABASE_URL userinfo: $($_.Exception.Message)" "DEBUG"
    }
    return $null
}

function Resolve-DatabaseCredentials {
    param([string]$Path, [int]$Port)
    $envMap = Read-DenteEnvMap -Path $Path
    $dbUser = if ($envMap.ContainsKey("POSTGRES_USER") -and $envMap["POSTGRES_USER"]) { $envMap["POSTGRES_USER"] } else { "dental" }
    $dbName = if ($envMap.ContainsKey("POSTGRES_DB") -and $envMap["POSTGRES_DB"]) { $envMap["POSTGRES_DB"] } else { "dental_crm" }
    $dbPass = if ($envMap.ContainsKey("POSTGRES_PASSWORD") -and $envMap["POSTGRES_PASSWORD"]) { $envMap["POSTGRES_PASSWORD"] } else { Get-PasswordFromDatabaseUrl -DatabaseUrl $envMap["DATABASE_URL"] }
    $dbUrl = if ($envMap.ContainsKey("DATABASE_URL") -and $envMap["DATABASE_URL"]) { $envMap["DATABASE_URL"] } else { $null }
    if (-not $dbUrl -and $dbPass) {
        $encodedPass = [System.Uri]::EscapeDataString($dbPass)
        $dbUrl = "postgres://${dbUser}:${encodedPass}@127.0.0.1:${Port}/${dbName}"
    }
    return @{ User = $dbUser; Database = $dbName; Password = $dbPass; Url = $dbUrl }
}

function Sync-EnvFile {
    param([string]$Path, [int]$Port)
    if (-not (Test-Path $Path)) {
        Write-PreflightLog "Env file '$Path' does not exist yet. Creating default config with CSPRNG password..." "INFO"
        $dir = Split-Path -Parent $Path
        if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
        $pgPassword = New-CsprngHexSecret -ByteLength 24
        $defaultEnv = @"
NODE_ENV=production
DENTE_NODE_ROLE=server_host
API_HOST=0.0.0.0
PORT=4443
API_PORT=4443
DENTE_LAN_HTTPS_ENABLED=1
DENTE_LAN_HTTPS_PORT=4443
DENTE_PG_HOST=127.0.0.1
WEB_ORIGIN=https://dente.local:4443,https://localhost:4443,https://127.0.0.1:4443
POSTGRES_USER=dental
POSTGRES_PASSWORD=$pgPassword
POSTGRES_DB=dental_crm
POSTGRES_PORT=$Port
PGPORT=$Port
DATABASE_URL=postgres://dental:$pgPassword@127.0.0.1:$Port/dental_crm
DENTE_DATA_DIR=$env:ProgramData\DenteCRM\data
DENTE_CONFIG_DIR=$env:ProgramData\DenteCRM
DENTE_LAN_TLS_CERT_PATH=$env:ProgramData\DenteCRM\lan-tls\leaf-cert.pem
DENTE_LAN_TLS_KEY_PATH=$env:ProgramData\DenteCRM\lan-tls\leaf-key.pem
DENTE_LAN_CA_CERT_PATH=$env:ProgramData\DenteCRM\lan-tls\ca-cert.pem
DOCUMENT_STORAGE_PATH=$env:ProgramData\DenteCRM\data\storage\documents
ATTACHMENT_STORAGE_PATH=$env:ProgramData\DenteCRM\data\storage\attachments
MEDIA_VAULT_PATH=$env:ProgramData\DenteCRM\media-vault
"@
        [System.IO.File]::WriteAllText($Path, $defaultEnv, (New-Object System.Text.UTF8Encoding($false)))
        Write-PreflightLog "Generated baseline dente.env at '$Path' pointing to 127.0.0.1:$Port" "INFO"
        return
    }

    $existingEnv = Read-DenteEnvMap -Path $Path
    $dbUser = if ($existingEnv.ContainsKey("POSTGRES_USER") -and $existingEnv["POSTGRES_USER"]) { $existingEnv["POSTGRES_USER"] } else { "dental" }
    $dbName = if ($existingEnv.ContainsKey("POSTGRES_DB") -and $existingEnv["POSTGRES_DB"]) { $existingEnv["POSTGRES_DB"] } else { "dental_crm" }
    $dbPass = if ($existingEnv.ContainsKey("POSTGRES_PASSWORD") -and $existingEnv["POSTGRES_PASSWORD"]) { $existingEnv["POSTGRES_PASSWORD"] } else { Get-PasswordFromDatabaseUrl -DatabaseUrl $existingEnv["DATABASE_URL"] }
    $generatedPass = $false
    if (-not $dbPass) {
        $dbPass = New-CsprngHexSecret -ByteLength 24
        $generatedPass = $true
    }
    $encodedDbPass = [System.Uri]::EscapeDataString($dbPass)

    $raw = [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8)
    $lines = $raw -split "\r?\n"
    $newLines = @()
    $updatedDbUrl = $false
    $updatedPort = $false
    $updatedPgPort = $false
    $hasPgPassword = $false

    foreach ($line in $lines) {
        if ($line -match "^DATABASE_URL=") {
            $newLine = [System.Text.RegularExpressions.Regex]::Replace($line, "(@[a-zA-Z0-9_\.\-]+):(\d+)", "`${1}:$Port")
            $newLines += $newLine
            $updatedDbUrl = $true
        } elseif ($line -match "^POSTGRES_PASSWORD=") {
            if ($generatedPass) { $newLines += "POSTGRES_PASSWORD=$dbPass" } else { $newLines += $line }
            $hasPgPassword = $true
        } elseif ($line -match "^POSTGRES_PORT=") {
            $newLines += "POSTGRES_PORT=$Port"
            $updatedPort = $true
        } elseif ($line -match "^PGPORT=") {
            $newLines += "PGPORT=$Port"
            $updatedPgPort = $true
        } else {
            $newLines += $line
        }
    }

    if (-not $hasPgPassword) { $newLines += "POSTGRES_PASSWORD=$dbPass" }
    if (-not $updatedDbUrl) { $newLines += "DATABASE_URL=postgres://${dbUser}:${encodedDbPass}@127.0.0.1:$Port/$dbName" }
    if (-not $updatedPort) { $newLines += "POSTGRES_PORT=$Port" }
    if (-not $updatedPgPort) { $newLines += "PGPORT=$Port" }

    $finalContent = ($newLines -join "`r`n") + "`r`n"
    [System.IO.File]::WriteAllText($Path, $finalContent, (New-Object System.Text.UTF8Encoding($false)))
    Write-PreflightLog "Synchronized dente.env: DATABASE_URL pointing to 127.0.0.1:$Port (PGPORT=$Port)" "INFO"
}

Sync-PostgresConf -ConfigDir $DataDir -Port $activePort
Sync-EnvFile -Path $EnvFile -Port $activePort

# -----------------------------------------------------------------------------
# 5. POSTGRESQL CLUSTER INTEGRITY CHECK & INITIALIZATION
# -----------------------------------------------------------------------------
$pgVersionFile = Join-Path $DataDir "PG_VERSION"
if (-not (Test-Path $pgVersionFile)) {
    Write-PreflightLog "PostgreSQL cluster not detected at '$DataDir'. Initializing cluster..." "WARN"
    
    $initDbExe = "initdb.exe"
    if ($PgBinDir -and (Test-Path (Join-Path $PgBinDir "initdb.exe"))) {
        $initDbExe = Join-Path $PgBinDir "initdb.exe"
    }
    
    $initCreds = Resolve-DatabaseCredentials -Path $EnvFile -Port $activePort
    if (-not $initCreds.Password) {
        Write-PreflightLog "FATAL: POSTGRES_PASSWORD is missing in '$EnvFile' and cannot initialize cluster." "ERROR"
        exit 1
    }
    $pwFile = [System.IO.Path]::GetTempFileName()
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    Write-PreflightLog "Executing: $initDbExe -D `"$DataDir`" -U $($initCreds.User) -A scram-sha-256 --pwfile=<redacted> -E UTF8 --locale=C"
    try {
        [System.IO.File]::WriteAllText($pwFile, $initCreds.Password, $utf8NoBom)
        $initProcess = Start-Process -FilePath $initDbExe `
            -ArgumentList @("-D", "`"$DataDir`"", "-U", $initCreds.User, "-A", "scram-sha-256", "--pwfile=`"$pwFile`"", "-E", "UTF8", "--locale=C") `
            -NoNewWindow -Wait -PassThru
            
        if ($initProcess.ExitCode -eq 0) {
            Write-PreflightLog "PostgreSQL cluster successfully initialized at '$DataDir'." "INFO"
            Sync-PostgresConf -ConfigDir $DataDir -Port $activePort
        } else {
            Write-PreflightLog "initdb failed with exit code $($initProcess.ExitCode)" "ERROR"
            exit $initProcess.ExitCode
        }
    } catch {
        Write-PreflightLog "Failed to invoke initdb: $($_.Exception.Message)" "ERROR"
        exit 1
    } finally {
        if (Test-Path $pwFile) {
            Remove-Item -Path $pwFile -Force -ErrorAction SilentlyContinue
        }
    }
} else {
    $versionVal = Get-Content -Path $pgVersionFile -TotalCount 1 -ErrorAction SilentlyContinue
    Write-PreflightLog "PostgreSQL cluster intact (PG_VERSION: $versionVal)." "INFO"
}

# -----------------------------------------------------------------------------
# 6. START POSTGRESQL DAEMON & VERIFY READINESS (IF REQUESTED)
# -----------------------------------------------------------------------------
if ($StartPostgres) {
    Write-PreflightLog "Starting PostgreSQL daemon on port $activePort..."
    
    $postgresExe = "postgres.exe"
    if ($PgBinDir -and (Test-Path (Join-Path $PgBinDir "postgres.exe"))) {
        $postgresExe = Join-Path $PgBinDir "postgres.exe"
    }

    # Verify if already running on the active port
    $statusCheck = Test-PortListening -Port $activePort
    if (-not $statusCheck.IsListening) {
        try {
            $pgArgs = @("-D", "`"$DataDir`"", "-p", "$activePort", "-h", "127.0.0.1")
            Write-PreflightLog "Launching: $postgresExe $($pgArgs -join ' ')"
            
            Start-Process -FilePath $postgresExe -ArgumentList $pgArgs -WindowStyle Hidden
            
            # Wait for socket to become ready (up to 30 seconds)
            $ready = $false
            $sw = [System.Diagnostics.Stopwatch]::StartNew()
            while ($sw.ElapsedMilliseconds -lt 30000) {
                Start-Sleep -Milliseconds 500
                $probe = Test-PortListening -Port $activePort
                if ($probe.IsListening) {
                    $ready = $true
                    break
                }
            }

            if ($ready) {
                Write-PreflightLog "PostgreSQL successfully started and accepting connections on port $activePort in $($sw.ElapsedMilliseconds)ms." "INFO"
            } else {
                Write-PreflightLog "PostgreSQL failed to respond on port $activePort within 30 seconds." "ERROR"
                exit 1
            }
        } catch {
            Write-PreflightLog "Failed to start PostgreSQL daemon: $($_.Exception.Message)" "ERROR"
            exit 1
        }
    } else {
        Write-PreflightLog "PostgreSQL daemon is already active on port $activePort." "INFO"
    }
}

# -----------------------------------------------------------------------------
# 7. VERIFY DATABASE 'dental_crm' & EXECUTE MIGRATIONS (DEFECT 3)
# -----------------------------------------------------------------------------
function Set-DenteNodePath {
    $candidates = @(
        (Join-Path $scriptRoot "..\node_modules"),
        (Join-Path $scriptRoot "..\server\node_modules"),
        (Join-Path $scriptRoot "..\..\node_modules"),
        (Join-Path $scriptRoot "..\..\..\node_modules")
    )
    $valid = $candidates | Where-Object { Test-Path $_ }
    if ($valid) { $env:NODE_PATH = ($valid -join ";") }
}

function Ensure-DatabaseExists {
    param(
        [int]$Port,
        [string]$NodeBinary,
        [string]$PostgresBinDir
    )
    
    Write-PreflightLog "Verifying existence of 'dental_crm' database on port $Port..." "INFO"
    
    # 1. Try createdb.exe if available in PostgresBinDir or PATH
    $createdbExe = $null
    if ($PostgresBinDir -and (Test-Path (Join-Path $PostgresBinDir "createdb.exe"))) {
        $createdbExe = Join-Path $PostgresBinDir "createdb.exe"
    } elseif (Get-Command createdb.exe -ErrorAction SilentlyContinue) {
        $createdbExe = (Get-Command createdb.exe).Source
    }

    $creds = Resolve-DatabaseCredentials -Path $EnvFile -Port $Port
    if (-not $creds.Password) {
        Write-PreflightLog "POSTGRES_PASSWORD missing in '$EnvFile'; cannot authenticate to PostgreSQL." "ERROR"
        return $false
    }

    if ($createdbExe) {
        Write-PreflightLog "Executing createdb via $createdbExe..." "INFO"
        try {
            $pinfo = New-Object System.Diagnostics.ProcessStartInfo
            $pinfo.FileName = $createdbExe
            $pinfo.Arguments = "-h 127.0.0.1 -p $Port -U $($creds.User) -E UTF8 $($creds.Database)"
            $pinfo.RedirectStandardOutput = $true
            $pinfo.RedirectStandardError = $true
            $pinfo.UseShellExecute = $false
            $pinfo.CreateNoWindow = $true
            $pinfo.EnvironmentVariables["PGPASSWORD"] = $creds.Password

            $proc = [System.Diagnostics.Process]::Start($pinfo)
            $stdout = $proc.StandardOutput.ReadToEnd()
            $stderr = $proc.StandardError.ReadToEnd()
            $null = $proc.WaitForExit(15000)

            if ($proc.ExitCode -eq 0 -or $stderr -match "already exists" -or $stdout -match "already exists") {
                Write-PreflightLog "Database '$($creds.Database)' verified via createdb." "INFO"
                return $true
            }
        } catch {
            Write-PreflightLog "createdb.exe invocation error: $($_.Exception.Message). Falling back to Node pg." "WARN"
        }
    }

    # 2. Node.js pg client fallback
    $resolvedNode = if ($NodeBinary -and (Test-Path $NodeBinary)) { $NodeBinary } else { (Get-Command node.exe -ErrorAction SilentlyContinue).Source }
    if (-not $resolvedNode) {
        Write-PreflightLog "Node.js binary not available to verify database existence." "WARN"
        return $false
    }

    $jsScript = @"
const pg = require('pg');
const port = parseInt(process.env.TARGET_PG_PORT || '5432', 10);
const primaryUser = process.env.TARGET_PG_USER || 'dental';
const primaryPassword = process.env.TARGET_PG_PASSWORD || '';
const targetDb = process.env.TARGET_PG_DB || 'dental_crm';
if (!/^[a-zA-Z0-9_]+$/.test(targetDb)) {
  console.error('[PREFLIGHT] Invalid target database identifier');
  process.exit(1);
}
if (!primaryPassword) {
  console.error('[PREFLIGHT] TARGET_PG_PASSWORD is required');
  process.exit(1);
}
const users = primaryUser === 'postgres' ? ['postgres'] : [primaryUser, 'postgres'];

async function run() {
  let connected = false;
  let lastError = null;

  for (const user of users) {
    for (const db of ['postgres', 'template1']) {
      const client = new pg.Client({
        host: '127.0.0.1',
        port: port,
        user: user,
        password: primaryPassword,
        database: db,
        connectionTimeoutMillis: 5000,
      });
      try {
        await client.connect();
        connected = true;
        const res = await client.query('SELECT 1 FROM pg_database WHERE datname = \$1', [targetDb]);
        if (res.rowCount === 0) {
          process.stdout.write('[PREFLIGHT] Database not found. Creating database...\n');
          await client.query('CREATE DATABASE "' + targetDb + '"');
          process.stdout.write('[PREFLIGHT] Database created successfully.\n');
        } else {
          process.stdout.write('[PREFLIGHT] Database already exists.\n');
        }
        await client.end();
        return process.exit(0);
      } catch (err) {
        lastError = err;
        try { await client.end(); } catch (_) {}
      }
    }
  }

  if (!connected) {
    console.error('[PREFLIGHT] Could not connect to PostgreSQL:', lastError ? lastError.message : 'Unknown error');
    process.exit(1);
  }
}

run().catch((err) => {
  console.error('[PREFLIGHT] Database creation failed:', err.message);
  process.exit(1);
});
"@

    try {
        Set-DenteNodePath

        $pinfo = New-Object System.Diagnostics.ProcessStartInfo
        $pinfo.FileName = $resolvedNode
        $pinfo.Arguments = "-"
        $pinfo.RedirectStandardInput = $true
        $pinfo.RedirectStandardOutput = $true
        $pinfo.RedirectStandardError = $true
        $pinfo.UseShellExecute = $false
        $pinfo.CreateNoWindow = $true
        $pinfo.EnvironmentVariables["TARGET_PG_PORT"] = "$Port"
        $pinfo.EnvironmentVariables["TARGET_PG_USER"] = $creds.User
        $pinfo.EnvironmentVariables["TARGET_PG_PASSWORD"] = $creds.Password
        $pinfo.EnvironmentVariables["TARGET_PG_DB"] = $creds.Database

        $proc = [System.Diagnostics.Process]::Start($pinfo)
        $proc.StandardInput.Write($jsScript)
        $proc.StandardInput.Close()

        $stdout = $proc.StandardOutput.ReadToEnd()
        $stderr = $proc.StandardError.ReadToEnd()
        $null = $proc.WaitForExit(20000)

        if ($stdout) {
            foreach ($line in ($stdout -split "\r?\n")) {
                if ($line.Trim()) { Write-PreflightLog $line "INFO" }
            }
        }
        if ($proc.ExitCode -eq 0) {
            Write-PreflightLog "Database 'dental_crm' verified via Node pg client." "INFO"
            return $true
        } else {
            if ($stderr) {
                foreach ($line in ($stderr -split "\r?\n")) {
                    if ($line.Trim()) { Write-PreflightLog $line "WARN" }
                }
            }
            Write-PreflightLog "Node pg client exited with code $($proc.ExitCode)" "WARN"
            return $false
        }
    } catch {
        Write-PreflightLog "Failed to invoke Node pg client: $($_.Exception.Message)" "WARN"
        return $false
    }
}

function Invoke-Migrations {
    param(
        [int]$Port,
        [string]$NodeBinary
    )
    
    $resolvedNode = if ($NodeBinary -and (Test-Path $NodeBinary)) { $NodeBinary } else { (Get-Command node.exe -ErrorAction SilentlyContinue).Source }
    if (-not $resolvedNode) {
        Write-PreflightLog "Node.js binary not available. Skipping migration runner in preflight." "WARN"
        return
    }

    $migrateCandidates = @(
        (Join-Path $scriptRoot "..\server\dist\scripts\migrate.js"),
        (Join-Path $scriptRoot "..\..\apps\api\dist\scripts\migrate.js"),
        (Join-Path $scriptRoot "..\..\..\apps\api\dist\scripts\migrate.js")
    )
    $migrateScript = $null
    foreach ($cand in $migrateCandidates) {
        if ($cand -and (Test-Path $cand)) {
            $migrateScript = (Resolve-Path $cand).Path
            break
        }
    }

    if (-not $migrateScript) {
        Write-PreflightLog "Migration script (migrate.js) not found. Skipping migration runner in preflight." "WARN"
        return
    }

    $creds = Resolve-DatabaseCredentials -Path $EnvFile -Port $Port
    if (-not $creds.Url) {
        Write-PreflightLog "DATABASE_URL / POSTGRES_PASSWORD missing in '$EnvFile'. Skipping migration runner." "ERROR"
        return
    }
    Write-PreflightLog "Executing database migrations via $migrateScript on port $Port..." "INFO"
    $env:DATABASE_URL = $creds.Url
    $env:PGPORT = "$Port"
    Set-DenteNodePath

    try {
        $pinfo = New-Object System.Diagnostics.ProcessStartInfo
        $pinfo.FileName = $resolvedNode
        $pinfo.Arguments = "`"$migrateScript`""
        $pinfo.RedirectStandardOutput = $true
        $pinfo.RedirectStandardError = $true
        $pinfo.UseShellExecute = $false
        $pinfo.CreateNoWindow = $true

        $process = [System.Diagnostics.Process]::Start($pinfo)
        $stdout = $process.StandardOutput.ReadToEnd()
        $stderr = $process.StandardError.ReadToEnd()
        $null = $process.WaitForExit(90000)

        if ($stdout) {
            foreach ($line in ($stdout -split "\r?\n")) {
                if ($line.Trim()) { Write-PreflightLog "$line" "INFO" }
            }
        }
        if ($stderr) {
            foreach ($line in ($stderr -split "\r?\n")) {
                if ($line.Trim()) { Write-PreflightLog "$line" "WARN" }
            }
        }

        if ($process.ExitCode -eq 0) {
            Write-PreflightLog "Database migrations applied successfully." "INFO"
        } else {
            Write-PreflightLog "Migration runner exited with code $($process.ExitCode)" "ERROR"
        }
    } catch {
        Write-PreflightLog "Failed to execute migration runner: $($_.Exception.Message)" "ERROR"
    }
}

$portReady = Test-PortListening -Port $activePort
if ($portReady.IsListening) {
    Write-PreflightLog "PostgreSQL is listening on port $activePort. Ensuring database and applying migrations..." "INFO"
    $dbOk = Ensure-DatabaseExists -Port $activePort -NodeBinary $NodeBin -PostgresBinDir $PgBinDir
    if ($dbOk) {
        Invoke-Migrations -Port $activePort -NodeBinary $NodeBin
    }
} else {
    Write-PreflightLog "PostgreSQL daemon is not currently listening on port $activePort. Database creation and migrations will run on service startup." "WARN"
}

Write-PreflightLog "=== Preflight Checks Completed Successfully. Target Port: $activePort ===" "INFO"
exit 0
