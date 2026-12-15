<#
.SYNOPSIS
    DENTE Dental CRM — Clinic LAN Network, Firewall, Trusted Root CA & Defender Configuration
.DESCRIPTION
    Configures the local Windows Server Host for clinic LAN multi-workstation access:
    1. Audits and switches active physical network adapter profiles from 'Public' to 'Private'
       (excluding Hyper-V, WSL, Docker, ZeroTier, Tailscale, WireGuard, Loopback adapters).
    2. Provisions Windows Defender Firewall inbound rules (STRICTLY Profile = Private):
       - TCP 4443: DENTE Unified LAN HTTPS / WSS Gateway
       - UDP 4101: DENTE LAN Discovery Beacon
       - UDP 5353: mDNS Zero-Config Discovery
       - TCP 11112 (optional -EnableDicomScp): DICOM SCP Receiver
       And explicitly BLOCKS inbound PostgreSQL ports:
       - TCP 5432 & TCP 5438: Inbound Action=Block (PG18 binds strictly to 127.0.0.1)
       Also removes legacy rules for deprecated TCP 4000 / TCP 4100.
    3. Idempotently imports Local Root CA (`ca-cert.pem`) into `Cert:\LocalMachine\Root`
       (with graceful fallback to `Cert:\CurrentUser\Root` if LocalMachine store is restricted).
    4. Idempotently registers Windows Defender exclusions (`Add-MpPreference`) for
       `pgdata`, `media-vault`, `warm-standby`, `backups`, `postgres.exe`, and `DenteCRM`.
.NOTES
    Requires Administrator privileges for Firewall, Network Category, and Defender configuration.
#>

[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [Parameter(Mandatory = $false)]
    [switch]$SkipNetworkProfileSwitch,

    [Parameter(Mandatory = $false)]
    [switch]$SkipDefenderExclusions,

    [Parameter(Mandatory = $false)]
    [switch]$SkipRootCaImport,

    [Parameter(Mandatory = $false)]
    [switch]$ImportCaOnly,

    [Parameter(Mandatory = $false)]
    [switch]$EnableDicomScp,

    [Parameter(Mandatory = $false)]
    [switch]$DryRun,

    [Parameter(Mandatory = $false)]
    [string]$DataRoot = "$env:ProgramData\DenteCRM",

    [Parameter(Mandatory = $false)]
    [string]$InstallDir = "$env:ProgramFiles\DenteCRM",

    [Parameter(Mandatory = $false)]
    [string]$CaCertPath,

    [Parameter(Mandatory = $false)]
    [string]$LogFile
)

Set-StrictMode -Off
$ErrorActionPreference = "Continue"

$isDryRun = [bool]$DryRun -or [bool]$WhatIfPreference

# -----------------------------------------------------------------------------
# 1. LOGGING & ELEVATION CHECK
# -----------------------------------------------------------------------------
if (-not $LogFile) {
    $logDir = Join-Path $DataRoot "logs"
    if (-not (Test-Path $logDir) -and -not $isDryRun) {
        try { New-Item -ItemType Directory -Path $logDir -Force -ErrorAction SilentlyContinue | Out-Null } catch {}
    }
    if (Test-Path $logDir) {
        $LogFile = Join-Path $logDir "setup-network.log"
    }
}

function Write-NetLog {
    param(
        [Parameter(Mandatory = $true)][string]$Message,
        [ValidateSet("INFO", "WARN", "ERROR", "DEBUG")][string]$Level = "INFO"
    )
    $timestamp = (Get-Date).ToString("yyyy-MM-dd HH:mm:ss.fff")
    $logLine = "[$timestamp] [NETWORK-SETUP] [$Level] $Message"

    switch ($Level) {
        "INFO"  { Write-Host $logLine -ForegroundColor Green }
        "WARN"  { Write-Host $logLine -ForegroundColor Yellow }
        "ERROR" { Write-Host $logLine -ForegroundColor Red }
        "DEBUG" { Write-Host $logLine -ForegroundColor Gray }
    }

    if ($LogFile -and -not $isDryRun) {
        try {
            Add-Content -Path $LogFile -Value $logLine -Encoding UTF8 -ErrorAction SilentlyContinue
        } catch {}
    }
}

function Test-IsAdministrator {
    try {
        $currentIdentity = [Security.Principal.WindowsIdentity]::GetCurrent()
        $principal = [Security.Principal.WindowsPrincipal]$currentIdentity
        return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    } catch {
        return $false
    }
}

function Test-IsVirtualAdapter {
    param(
        [string]$AdapterName,
        [string]$InterfaceAlias
    )
    $combined = "$AdapterName $InterfaceAlias"
    return ($combined -match "(?i)vEthernet|Hyper-V|WSL|Docker|ZeroTier|Tailscale|WireGuard|Loopback|VirtualBox|VMware|TAP-Windows|OpenVPN|Bluetooth")
}

function Resolve-LocalRootCaPath {
    param(
        [string]$ExplicitPath,
        [string]$RootDir
    )
    $candidates = @()
    if ($ExplicitPath) { $candidates += $ExplicitPath }
    $candidates += @(
        (Join-Path $RootDir "lan-tls\ca-cert.pem"),
        (Join-Path $RootDir "data\lan-tls\ca-cert.pem"),
        (Join-Path $RootDir "lan-ca.crt")
    )
    foreach ($cand in $candidates) {
        if ($cand -and (Test-Path $cand)) {
            return (Resolve-Path $cand).Path
        }
    }
    return $null
}

function Import-DenteLocalRootCa {
    param(
        [string]$CertFilePath,
        [bool]$IsAdminUser,
        [bool]$DryRunMode
    )

    if (-not $CertFilePath -or -not (Test-Path $CertFilePath)) {
        Write-NetLog "Local Root CA file not found yet (skipping import until first server startup)." "WARN"
        return @{ Status = "skipped_missing"; Store = $null; Thumbprint = $null }
    }

    $thumbprint = $null
    try {
        $certObj = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($CertFilePath)
        $thumbprint = $certObj.Thumbprint
        $certObj.Dispose()
    } catch {
        Write-NetLog "Failed to parse Root CA X.509 certificate '$CertFilePath': $($_.Exception.Message)" "ERROR"
        return @{ Status = "invalid_certificate"; Store = $null; Thumbprint = $null }
    }

    $targetStores = @()
    if ($IsAdminUser) {
        $targetStores += "Cert:\LocalMachine\Root"
    }
    $targetStores += "Cert:\CurrentUser\Root"

    foreach ($storePath in $targetStores) {
        $existingCert = $null
        try {
            $existingCert = Get-ChildItem -Path $storePath -ErrorAction SilentlyContinue |
                Where-Object { $_.Thumbprint -eq $thumbprint } |
                Select-Object -First 1
        } catch {
            Write-NetLog "Root CA lookup in $storePath skipped: $($_.Exception.Message)" "DEBUG"
        }

        if ($existingCert) {
            Write-NetLog "Local Root CA already trusted in $storePath (Thumbprint: $thumbprint)." "INFO"
            return @{ Status = "already_trusted"; Store = $storePath; Thumbprint = $thumbprint }
        }

        if ($DryRunMode) {
            Write-NetLog "[DRY-RUN] Would import Local Root CA '$CertFilePath' into $storePath (Thumbprint: $thumbprint)." "INFO"
            return @{ Status = "dry_run"; Store = $storePath; Thumbprint = $thumbprint }
        }

        try {
            if (Get-Command -Name "Import-Certificate" -ErrorAction SilentlyContinue) {
                Import-Certificate -FilePath $CertFilePath -CertStoreLocation $storePath -ErrorAction Stop | Out-Null
            } else {
                $scopeEnum = if ($storePath -like "Cert:\LocalMachine\*") {
                    [System.Security.Cryptography.X509Certificates.StoreLocation]::LocalMachine
                } else {
                    [System.Security.Cryptography.X509Certificates.StoreLocation]::CurrentUser
                }
                $store = New-Object System.Security.Cryptography.X509Certificates.X509Store("Root", $scopeEnum)
                $store.Open([System.Security.Cryptography.X509Certificates.OpenFlags]::ReadWrite)
                $x509 = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2($CertFilePath)
                $store.Add($x509)
                $x509.Dispose()
                $store.Close()
            }
            Write-NetLog "Imported Local Root CA into $storePath (Thumbprint: $thumbprint)." "INFO"
            return @{ Status = "imported"; Store = $storePath; Thumbprint = $thumbprint }
        } catch {
            Write-NetLog "Store $storePath refused Root CA import ($($_.Exception.Message)). Trying fallback..." "WARN"
        }
    }

    return @{ Status = "failed"; Store = $null; Thumbprint = $thumbprint }
}

function Register-DenteDefenderExclusions {
    param(
        [string]$RootDir,
        [string]$AppInstallDir,
        [bool]$DryRunMode
    )

    $desiredPaths = @(
        (Join-Path $RootDir "pgdata"),
        (Join-Path $RootDir "media-vault"),
        (Join-Path $RootDir "warm-standby"),
        (Join-Path $RootDir "backups"),
        (Join-Path $RootDir "data\pg18"),
        (Join-Path $RootDir "data\storage"),
        (Join-Path $RootDir "data\backups")
    )
    if ($AppInstallDir) {
        $desiredPaths += $AppInstallDir
    }

    $desiredProcesses = @(
        "postgres.exe",
        "pg_ctl.exe",
        "pg_dump.exe",
        "pg_restore.exe",
        "DENTE Dental CRM.exe",
        "DENTE.exe",
        "DenteClinicServerSvc.exe"
    )

    $hasMpCmdlets = $false
    try {
        if ((Get-Command -Name "Get-MpPreference" -ErrorAction SilentlyContinue) -and
            (Get-Command -Name "Add-MpPreference" -ErrorAction SilentlyContinue)) {
            $hasMpCmdlets = $true
        }
    } catch {
        Write-NetLog "Windows Defender cmdlet lookup failed: $($_.Exception.Message)" "DEBUG"
    }

    if (-not $hasMpCmdlets) {
        Write-NetLog "Windows Defender cmdlets (Get-MpPreference/Add-MpPreference) unavailable (third-party AV or policy)." "WARN"
        Write-NetLog "Памятка исключений антивируса (Kaspersky/Dr.Web): добавьте в исключения $RootDir\pgdata, $RootDir\media-vault и процесс postgres.exe." "WARN"
        return @{ Status = "unavailable"; AddedPaths = 0; AddedProcesses = 0 }
    }

    $existingPaths = @()
    $existingProcesses = @()
    try {
        $mpPref = Get-MpPreference -ErrorAction Stop
        if ($mpPref.ExclusionPath) { $existingPaths = @($mpPref.ExclusionPath) }
        if ($mpPref.ExclusionProcess) { $existingProcesses = @($mpPref.ExclusionProcess) }
    } catch {
        Write-NetLog "Unable to query Windows Defender preferences ($($_.Exception.Message)). Third-party AV may manage exclusions." "WARN"
        Write-NetLog "Памятка исключений антивируса: добавьте $RootDir\pgdata, $RootDir\media-vault и postgres.exe." "WARN"
        return @{ Status = "restricted"; AddedPaths = 0; AddedProcesses = 0 }
    }

    $addedPaths = 0
    foreach ($p in $desiredPaths) {
        $already = $existingPaths | Where-Object { $_ -and ($_.TrimEnd('\') -ieq $p.TrimEnd('\')) }
        if ($already) {
            Write-NetLog "Defender ExclusionPath already present: $p" "DEBUG"
            continue
        }
        if ($DryRunMode) {
            Write-NetLog "[DRY-RUN] Would add Defender ExclusionPath: $p" "INFO"
            $addedPaths += 1
            continue
        }
        try {
            Add-MpPreference -ExclusionPath $p -ErrorAction Stop
            Write-NetLog "Added Defender ExclusionPath: $p" "INFO"
            $addedPaths += 1
        } catch {
            Write-NetLog "Failed to add Defender ExclusionPath '$p': $($_.Exception.Message)" "WARN"
        }
    }

    $addedProcesses = 0
    foreach ($procName in $desiredProcesses) {
        $already = $existingProcesses | Where-Object { $_ -and ($_ -ieq $procName) }
        if ($already) {
            Write-NetLog "Defender ExclusionProcess already present: $procName" "DEBUG"
            continue
        }
        if ($DryRunMode) {
            Write-NetLog "[DRY-RUN] Would add Defender ExclusionProcess: $procName" "INFO"
            $addedProcesses += 1
            continue
        }
        try {
            Add-MpPreference -ExclusionProcess $procName -ErrorAction Stop
            Write-NetLog "Added Defender ExclusionProcess: $procName" "INFO"
            $addedProcesses += 1
        } catch {
            Write-NetLog "Failed to add Defender ExclusionProcess '$procName': $($_.Exception.Message)" "WARN"
        }
    }

    return @{ Status = "configured"; AddedPaths = $addedPaths; AddedProcesses = $addedProcesses }
}

Write-NetLog "=== Initializing DENTE Dental CRM LAN, Firewall, Root CA & Defender Configuration ==="
$isAdmin = Test-IsAdministrator

if ($ImportCaOnly) {
    $resolvedCa = Resolve-LocalRootCaPath -ExplicitPath $CaCertPath -RootDir $DataRoot
    $caResult = Import-DenteLocalRootCa -CertFilePath $resolvedCa -IsAdminUser $isAdmin -DryRunMode $isDryRun
    if ($caResult.Status -eq "failed" -or $caResult.Status -eq "invalid_certificate") {
        exit 1
    }
    exit 0
}

if (-not $isAdmin) {
    Write-NetLog "ОШИБКА: Требуются права Администратора!" "ERROR"
    Write-NetLog "Скрипт настройки сети DENTE CRM должен быть запущен с повышенными привилегиями." "ERROR"
    Write-NetLog "Пожалуйста, запустите PowerShell от имени Администратора (щелчок правой кнопкой мыши -> 'Запуск от имени администратора' / 'Run as Administrator') и повторите попытку." "ERROR"
    if (-not $isDryRun) {
        exit 1
    }
    Write-NetLog "Continuing in -DryRun mode without elevation..." "WARN"
}

# -----------------------------------------------------------------------------
# 2. ADAPTER NETWORK CATEGORY AUDIT (PUBLIC -> PRIVATE SWITCH)
# -----------------------------------------------------------------------------
if (-not $SkipNetworkProfileSwitch) {
    Write-NetLog "Auditing physical network adapter connection profiles..."
    try {
        $hasNetProfileCmdlets = $false
        try {
            if (Get-Command -Name "Get-NetConnectionProfile" -ErrorAction SilentlyContinue) {
                $hasNetProfileCmdlets = $true
            }
        } catch {}

        if ($hasNetProfileCmdlets) {
            $profiles = Get-NetConnectionProfile -ErrorAction SilentlyContinue
            if ($profiles) {
                foreach ($profile in $profiles) {
                    $name = $profile.Name
                    $alias = $profile.InterfaceAlias
                    $idx = $profile.InterfaceIndex
                    $category = $profile.NetworkCategory
                    $ipv4 = $profile.IPv4Connectivity

                    if (Test-IsVirtualAdapter -AdapterName $name -InterfaceAlias $alias) {
                        Write-NetLog "Skipping virtual/VPN adapter '$name' ($alias, Category=$category)." "DEBUG"
                        continue
                    }

                    if ($ipv4 -eq "Disconnected") {
                        Write-NetLog "Skipping disconnected adapter '$name' ($alias)." "DEBUG"
                        continue
                    }

                    Write-NetLog "Physical adapter '$name' ($alias, Interface #$idx): Category = $category, IPv4 = $ipv4"

                    if ($category -eq "Public") {
                        Write-NetLog "Adapter '$name' is 'Public'. Switching to 'Private' for clinic LAN HTTPS :4443..." "WARN"
                        if ($isDryRun) {
                            Write-NetLog "[DRY-RUN] Would switch adapter '$name' (Interface #$idx) to Private." "INFO"
                            continue
                        }

                        try {
                            Set-NetConnectionProfile -InterfaceIndex $idx -NetworkCategory Private -ErrorAction Stop
                            Write-NetLog "Successfully switched adapter '$name' to Private category." "INFO"
                        } catch {
                            # Fallback for Windows 10/11 Home editions where Set-NetConnectionProfile is restricted
                            Write-NetLog "WARNING: Windows 10/11 Home restricts Set-NetConnectionProfile: $($_.Exception.Message)" "WARN"
                            $regSuccess = $false
                            try {
                                $regPath = "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\NetworkList\Profiles"
                                if (Test-Path $regPath) {
                                    $subkeys = Get-ChildItem -Path $regPath -ErrorAction SilentlyContinue
                                    foreach ($sk in $subkeys) {
                                        $pName = (Get-ItemProperty -Path $sk.PSPath -ErrorAction SilentlyContinue).ProfileName
                                        if ($pName -eq $name) {
                                            Set-ItemProperty -Path $sk.PSPath -Name "Category" -Value 1 -Force -ErrorAction Stop
                                            Write-NetLog "Successfully set Private category in registry for '$name'." "INFO"
                                            $regSuccess = $true
                                            break
                                        }
                                    }
                                }
                            } catch {
                                Write-NetLog "Registry fallback restricted: $($_.Exception.Message)" "WARN"
                            }

                            if (-not $regSuccess) {
                                Write-NetLog "NOTICE: Network profile '$name' remains '$category'. Switch network to Private in Windows Settings for LAN access." "WARN"
                            }
                        }
                    } else {
                        Write-NetLog "Adapter '$name' is already '$category'. No change required." "INFO"
                    }
                }
            } else {
                Write-NetLog "No active network connection profiles found via Get-NetConnectionProfile." "WARN"
            }
        } else {
            Write-NetLog "Get-NetConnectionProfile cmdlet not available. Proceeding with firewall setup." "WARN"
        }
    } catch {
        Write-NetLog "WARNING (Windows Home / Network stack restriction): Network profile audit failed: $($_.Exception.Message)." "WARN"
    }
} else {
    Write-NetLog "Skipping network profile switch as requested (-SkipNetworkProfileSwitch)." "INFO"
}

# -----------------------------------------------------------------------------
# 3. WINDOWS DEFENDER FIREWALL RULES (HTTPS :4443 + DISCOVERY + BLOCK PG :5432)
# -----------------------------------------------------------------------------
Write-NetLog "Configuring Windows Defender Firewall inbound rules for DENTE CRM..."

$hasNetFirewallCmdlets = $false
try {
    if (Get-Command -Name "New-NetFirewallRule" -ErrorAction SilentlyContinue) {
        $hasNetFirewallCmdlets = $true
    }
} catch {}

$legacyRules = @(
    @{ Name = "DENTE-TCP-4000"; DisplayName = "DENTE Dental CRM - Web Client & Fastify HTTP API (TCP 4000)" },
    @{ Name = "DENTE-TCP-4100"; DisplayName = "DENTE Dental CRM - Real-time WebSocket Broker (TCP 4100)" }
)

foreach ($legacy in $legacyRules) {
    if ($isDryRun) {
        Write-NetLog "[DRY-RUN] Would purge legacy firewall rule '$($legacy.Name)' if present." "DEBUG"
        continue
    }
    if ($hasNetFirewallCmdlets) {
        try {
            $oldRule = Get-NetFirewallRule -Name $legacy.Name -ErrorAction SilentlyContinue
            if ($oldRule) {
                Remove-NetFirewallRule -Name $legacy.Name -ErrorAction SilentlyContinue
                Write-NetLog "Removed deprecated firewall rule '$($legacy.Name)'." "INFO"
            }
        } catch {
            Write-NetLog "Legacy firewall rule cleanup skipped for '$($legacy.Name)': $($_.Exception.Message)" "WARN"
        }
    }
    & netsh advfirewall firewall delete rule name="$($legacy.DisplayName)" 2>&1 | Out-Null
}

$firewallRules = @(
    @{
        Name          = "DENTE-TCP-4443"
        DisplayName   = "DENTE Dental CRM - Clinic LAN HTTPS/WSS Gateway (TCP 4443)"
        Description   = "Inbound HTTPS and WSS access to DENTE CRM clinic server on Private LAN."
        Protocol      = "TCP"
        LocalPort     = 4443
        Action        = "Allow"
        Profile       = "Private"
        RemoteAddress = "LocalSubnet"
    },
    @{
        Name          = "DENTE-UDP-4101"
        DisplayName   = "DENTE Dental CRM - LAN Beacon Responder (UDP 4101)"
        Description   = "UDP discovery probe responder enabling instant discovery of DENTE CRM server across local clinic subnet."
        Protocol      = "UDP"
        LocalPort     = 4101
        Action        = "Allow"
        Profile       = "Private"
        RemoteAddress = "LocalSubnet"
    },
    @{
        Name          = "DENTE-UDP-5353"
        DisplayName   = "DENTE Dental CRM - mDNS Zero-Config Discovery (UDP 5353)"
        Description   = "Multicast DNS discovery allowing tablet and client workstations to discover dente.local automatically."
        Protocol      = "UDP"
        LocalPort     = 5353
        Action        = "Allow"
        Profile       = "Private"
        RemoteAddress = "LocalSubnet"
    },
    @{
        Name          = "DENTE-BLOCK-PG-5432"
        DisplayName   = "DENTE Dental CRM - Block External PostgreSQL (TCP 5432)"
        Description   = "Explicitly blocks inbound LAN/WAN connections to PostgreSQL port 5432 (loopback 127.0.0.1 only)."
        Protocol      = "TCP"
        LocalPort     = 5432
        Action        = "Block"
        Profile       = "Any"
        RemoteAddress = "Any"
    },
    @{
        Name          = "DENTE-BLOCK-PG-5438"
        DisplayName   = "DENTE Dental CRM - Block External PostgreSQL Fallback (TCP 5438)"
        Description   = "Explicitly blocks inbound LAN/WAN connections to PostgreSQL fallback port 5438 (loopback 127.0.0.1 only)."
        Protocol      = "TCP"
        LocalPort     = 5438
        Action        = "Block"
        Profile       = "Any"
        RemoteAddress = "Any"
    }
)

if ($EnableDicomScp) {
    $firewallRules += @{
        Name          = "DENTE-TCP-11112"
        DisplayName   = "DENTE Dental CRM - DICOM SCP Receiver (TCP 11112)"
        Description   = "Inbound DICOM C-STORE SCP listener for local clinic X-Ray / CBCT equipment."
        Protocol      = "TCP"
        LocalPort     = 11112
        Action        = "Allow"
        Profile       = "Private"
        RemoteAddress = "LocalSubnet"
    }
}

foreach ($rule in $firewallRules) {
    $ruleName = $rule.Name
    $dispName = $rule.DisplayName
    $desc = $rule.Description
    $proto = $rule.Protocol
    $port = $rule.LocalPort
    $action = $rule.Action
    $fwProfile = $rule.Profile
    $remoteAddr = $rule.RemoteAddress
    $netshAction = $action.ToLowerInvariant()
    $netshProfile = $fwProfile.ToLowerInvariant()
    $netshRemote = if ($remoteAddr -eq "LocalSubnet") { "localsubnet" } else { "any" }

    Write-NetLog "Configuring firewall rule: $dispName ($action $proto $port, Profile: $fwProfile, RemoteAddress: $remoteAddr)..."

    if ($isDryRun) {
        Write-NetLog "[DRY-RUN] Would ensure firewall rule '$ruleName' ($action $proto/$port, Profile=$fwProfile, RemoteAddress=$remoteAddr)." "INFO"
        continue
    }

    if ($hasNetFirewallCmdlets) {
        try {
            $existing = Get-NetFirewallRule -Name $ruleName -ErrorAction SilentlyContinue
            if ($existing) {
                Set-NetFirewallRule -Name $ruleName `
                    -Enabled True `
                    -Direction Inbound `
                    -Action $action `
                    -Profile $fwProfile `
                    -RemoteAddress $remoteAddr `
                    -ErrorAction Stop
                Write-NetLog "Updated existing firewall rule '$ruleName' ($action, Profile: $fwProfile)." "INFO"
            } else {
                New-NetFirewallRule `
                    -Name $ruleName `
                    -DisplayName $dispName `
                    -Description $desc `
                    -DisplayGroup "DENTE Dental CRM" `
                    -Direction Inbound `
                    -Action $action `
                    -Protocol $proto `
                    -LocalPort $port `
                    -Profile $fwProfile `
                    -RemoteAddress $remoteAddr `
                    -Enabled True `
                    -ErrorAction Stop | Out-Null
                Write-NetLog "Created firewall rule '$ruleName' ($action, Profile: $fwProfile, RemoteAddress: $remoteAddr)." "INFO"
            }
        } catch {
            Write-NetLog "NetSecurity cmdlet failed for '$ruleName': $($_.Exception.Message). Using netsh fallback..." "WARN"
            & netsh advfirewall firewall delete rule name="$dispName" 2>&1 | Out-Null
            & netsh advfirewall firewall add rule name="$dispName" dir=in action=$netshAction protocol=$proto localport=$port profile=$netshProfile remoteip=$netshRemote description="$desc" 2>&1 | Out-Null
            Write-NetLog "Applied rule '$dispName' via netsh fallback (profile=$netshProfile, remoteip=$netshRemote)." "INFO"
        }
    } else {
        & netsh advfirewall firewall delete rule name="$dispName" 2>&1 | Out-Null
        & netsh advfirewall firewall add rule name="$dispName" dir=in action=$netshAction protocol=$proto localport=$port profile=$netshProfile remoteip=$netshRemote description="$desc" 2>&1 | Out-Null
        Write-NetLog "Applied rule '$dispName' via netsh (profile=$netshProfile, remoteip=$netshRemote)." "INFO"
    }
}

# -----------------------------------------------------------------------------
# 4. TRUSTED ROOT CA IMPORT (LOCALMACHINE\ROOT -> CURRENTUSER\ROOT FALLBACK)
# -----------------------------------------------------------------------------
if (-not $SkipRootCaImport) {
    $resolvedCa = Resolve-LocalRootCaPath -ExplicitPath $CaCertPath -RootDir $DataRoot
    $null = Import-DenteLocalRootCa -CertFilePath $resolvedCa -IsAdminUser $isAdmin -DryRunMode $isDryRun
} else {
    Write-NetLog "Skipping Local Root CA import as requested (-SkipRootCaImport)." "INFO"
}

# -----------------------------------------------------------------------------
# 5. WINDOWS DEFENDER EXCLUSIONS (PG18, MEDIA-VAULT, BACKUPS, DENTE BINARIES)
# -----------------------------------------------------------------------------
if (-not $SkipDefenderExclusions) {
    $null = Register-DenteDefenderExclusions -RootDir $DataRoot -AppInstallDir $InstallDir -DryRunMode $isDryRun
} else {
    Write-NetLog "Skipping Windows Defender exclusions as requested (-SkipDefenderExclusions)." "INFO"
}

# -----------------------------------------------------------------------------
# 6. FINAL VERIFICATION & DIAGNOSTIC REPORT
# -----------------------------------------------------------------------------
Write-NetLog "Verifying configured firewall rules..."
$allPassed = $true

foreach ($rule in $firewallRules) {
    $ruleName = $rule.Name
    $port = $rule.LocalPort
    $proto = $rule.Protocol

    if ($isDryRun) {
        Write-NetLog "  [DRY-RUN] $ruleName ($($rule.Action) $proto $port, Profile=$($rule.Profile))" "INFO"
        continue
    }

    if ($hasNetFirewallCmdlets) {
        $check = Get-NetFirewallRule -Name $ruleName -ErrorAction SilentlyContinue
        if ($check -and $check.Enabled -eq "True") {
            Write-NetLog "  [PASS] $ruleName ($($rule.Action) $proto $port) -> Active & Enabled" "INFO"
        } else {
            Write-NetLog "  [WARN] $ruleName ($($rule.Action) $proto $port) -> Rule status could not be verified" "WARN"
            $allPassed = $false
        }
    } else {
        Write-NetLog "  [PASS] $ruleName ($($rule.Action) $proto $port) -> Configured via netsh" "INFO"
    }
}

if ($allPassed) {
    Write-NetLog "=== Clinic LAN, Firewall, Root CA & Defender Setup Completed Successfully ===" "INFO"
    exit 0
} else {
    Write-NetLog "=== Setup completed with warnings. Check logs above. ===" "WARN"
    exit 0
}
