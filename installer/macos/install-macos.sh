#!/usr/bin/env bash
# =============================================================================
# DENTE Dental CRM — macOS Deployment & LaunchAgent Installer (08V)
#
# Supports:
# - Apple Silicon M1/M2/M3/M4 (arm64, /opt/homebrew) & Intel (x86_64, /usr/local)
# - macOS 12+ (Monterey, Ventura, Sonoma, Sequoia)
# - 4 topology modes: solo_local | server_host | client_workstation | cloud_saas
# - RAM profiles: potato (4 GB) | standard (8 GB) | pro (16+ GB)
# - Canonical 08V ports: HTTPS LAN :4443, loopback API :4100, UDP :4101, mDNS :5353, PG18 :5432
# =============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export PATH="/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/local/sbin:${PATH:-}:/usr/bin:/bin:/usr/sbin:/sbin"

NODE_ROLE="server_host"
RAM_TIER=""
NON_INTERACTIVE=false

while [[ $# -gt 0 ]]; do
    case "$1" in
        --mode)
            NODE_ROLE="$2"
            shift 2
            ;;
        --ram-tier)
            RAM_TIER="$2"
            shift 2
            ;;
        --non-interactive|-y)
            NON_INTERACTIVE=true
            shift
            ;;
        --help|-h)
            echo "Usage: bash $0 [--mode solo_local|server_host|client_workstation|cloud_saas] [--ram-tier potato|standard|pro] [--non-interactive]"
            exit 0
            ;;
        *)
            echo "Unknown option: $1" >&2
            exit 1
            ;;
    esac
done

case "$NODE_ROLE" in
    solo_local|server_host|client_workstation|cloud_saas) ;;
    *)
        echo "Error: invalid --mode '$NODE_ROLE'. Expected solo_local, server_host, client_workstation, or cloud_saas." >&2
        exit 1
        ;;
esac

GREEN="\033[0;32m"
YELLOW="\033[0;33m"
RED="\033[0;31m"
CYAN="\033[0;36m"
BOLD="\033[1m"
RESET="\033[0m"

printf '%b\n' "${CYAN}${BOLD}=================================================================${RESET}"
printf '%b\n' "${CYAN}${BOLD}           DENTE DENTAL CRM — MACOS INSTALLER (08V)              ${RESET}"
printf '%b\n\n' "${CYAN}${BOLD}=================================================================${RESET}"

ARCH="$(uname -m)"
OS_VER="$(sw_vers -productVersion 2>/dev/null || echo "Unknown")"
USER_ID="$(id -u)"

if [[ "$ARCH" == "arm64" ]]; then
    BREW_PREFIX="/opt/homebrew"
else
    BREW_PREFIX="/usr/local"
fi

# Detect RAM tier automatically when not passed explicitly
TOTAL_MEM_BYTES="$(sysctl -n hw.memsize 2>/dev/null || echo 8589934592)"
TOTAL_MEM_MB=$((TOTAL_MEM_BYTES / 1024 / 1024))
if [[ -z "$RAM_TIER" ]]; then
    if [[ "$TOTAL_MEM_MB" -le 4608 ]]; then
        RAM_TIER="potato"
    elif [[ "$TOTAL_MEM_MB" -le 10240 ]]; then
        RAM_TIER="standard"
    else
        RAM_TIER="pro"
    fi
fi

case "$RAM_TIER" in
    potato|standard) NODE_MAX_OLD_SPACE_MB=1024 ;;
    pro)             NODE_MAX_OLD_SPACE_MB=1536 ;;
    *)
        echo "Error: invalid --ram-tier '$RAM_TIER'. Expected potato, standard, or pro." >&2
        exit 1
        ;;
esac

printf '%b\n' "${BOLD}Target Environment:${RESET}"
printf ' • Operating System : macOS %s (%s)\n' "$OS_VER" "$ARCH"
printf ' • Topology Mode    : %s\n' "$NODE_ROLE"
printf ' • RAM Profile      : %s (%s MB detected, NODE_OPTIONS=--max-old-space-size=%s)\n' "$RAM_TIER" "$TOTAL_MEM_MB" "$NODE_MAX_OLD_SPACE_MB"
printf ' • User Account     : %s (UID: %s)\n\n' "${USER:-unknown}" "$USER_ID"

# 1. Homebrew check
printf '%b\n' "${CYAN}[1/6] Checking Homebrew package manager...${RESET}"
BREW_BIN=""
if command -v brew >/dev/null 2>&1; then
    BREW_BIN="$(command -v brew)"
elif [[ -x "$BREW_PREFIX/bin/brew" ]]; then
    BREW_BIN="$BREW_PREFIX/bin/brew"
fi

if [[ -n "$BREW_BIN" ]]; then
    printf ' • Homebrew         : %b%s%b\n' "$GREEN" "$BREW_BIN" "$RESET"
elif [[ "$NON_INTERACTIVE" == "false" ]]; then
    printf ' • Homebrew         : %bNot installed%b\n' "$YELLOW" "$RESET"
    read -r -p "Install Homebrew now? [Y/n]: " brew_ans
    if [[ ! "$brew_ans" =~ ^[Nn]$ ]]; then
        /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
        if [[ -x "$BREW_PREFIX/bin/brew" ]]; then
            BREW_BIN="$BREW_PREFIX/bin/brew"
            eval "$("$BREW_BIN" shellenv)"
        fi
    fi
fi

# 2. Node.js LTS check (>= 20)
printf '\n%b\n' "${CYAN}[2/6] Checking Node.js LTS runtime...${RESET}"
NODE_READY=false
check_node() {
    if command -v node >/dev/null 2>&1; then
        local raw_ver major_ver
        raw_ver="$(node -v | tr -d 'v')"
        major_ver="${raw_ver%%.*}"
        if [[ "$major_ver" -ge 20 ]]; then
            printf ' • Node.js          : %bv%s%b\n' "$GREEN" "$raw_ver" "$RESET"
            NODE_READY=true
            return 0
        fi
    fi
    return 1
}

check_node || true
if [[ "$NODE_READY" == "false" && -n "$BREW_BIN" ]]; then
    "$BREW_BIN" install node
    eval "$("$BREW_BIN" shellenv)" 2>/dev/null || true
    check_node || true
fi
if [[ "$NODE_READY" == "false" ]]; then
    printf '%bError: Node.js 20+ is required. Run: brew install node%b\n' "$RED" "$RESET" >&2
    exit 1
fi

# 3. PostgreSQL 18 check (only for local DB modes: solo_local | server_host)
printf '\n%b\n' "${CYAN}[3/6] Checking PostgreSQL 18 engine...${RESET}"
locate_pg_binary() {
    local bin="$1"
    local p
    for p in \
        "$BREW_PREFIX/opt/postgresql@18/bin" \
        "$BREW_PREFIX/opt/postgresql@17/bin" \
        "$BREW_PREFIX/opt/postgresql@16/bin" \
        "$BREW_PREFIX/bin" \
        "/Applications/Postgres.app/Contents/Versions/latest/bin"; do
        if [[ -x "$p/$bin" ]]; then
            echo "$p/$bin"
            return 0
        fi
    done
    command -v "$bin" 2>/dev/null || return 1
}

if [[ "$NODE_ROLE" == "solo_local" || "$NODE_ROLE" == "server_host" ]]; then
    PG_READY=false
    if locate_pg_binary "initdb" >/dev/null && locate_pg_binary "pg_ctl" >/dev/null; then
        PG_READY=true
        printf ' • PostgreSQL       : %b%s%b\n' "$GREEN" "$(dirname "$(locate_pg_binary "pg_ctl")")" "$RESET"
    elif [[ -n "$BREW_BIN" ]]; then
        echo "Installing PostgreSQL 18 via Homebrew..."
        "$BREW_BIN" install postgresql@18
        PG_READY=true
    fi
    if [[ "$PG_READY" == "false" ]]; then
        printf '%bError: PostgreSQL 18 is required for %s mode. Run: brew install postgresql@18%b\n' "$RED" "$NODE_ROLE" "$RESET" >&2
        exit 1
    fi
else
    printf ' • PostgreSQL       : %bSkipped (0 local DB for %s)%b\n' "$GREEN" "$NODE_ROLE" "$RESET"
fi

# 4. Data directories, dente.env & Local Root CA TLS bootstrap
printf '\n%b\n' "${CYAN}[4/6] Initializing directories, configuration & LAN TLS...${RESET}"
DENTE_APP_SUPPORT="$HOME/Library/Application Support/DenteCRM"
DENTE_DATA_DIR="$DENTE_APP_SUPPORT/data"
PG_DATA_DIR="$DENTE_DATA_DIR/pg18"
DENTE_LOG_DIR="$HOME/Library/Logs/DenteCRM"
DENTE_BACKUP_DIR="$DENTE_APP_SUPPORT/backups"
DENTE_DOCS_DIR="$DENTE_DATA_DIR/storage/documents"
DENTE_ATTACHMENTS_DIR="$DENTE_DATA_DIR/storage/attachments"
DENTE_ENV_FILE="$DENTE_APP_SUPPORT/dente.env"

mkdir -p "$DENTE_APP_SUPPORT" "$DENTE_DATA_DIR" "$DENTE_LOG_DIR" \
    "$DENTE_BACKUP_DIR" "$DENTE_DOCS_DIR" "$DENTE_ATTACHMENTS_DIR"
chmod 755 "$DENTE_APP_SUPPORT" "$DENTE_LOG_DIR"

node "$SCRIPT_DIR/service-bootstrap.mjs" \
    --init-env \
    --config-dir "$DENTE_APP_SUPPORT" \
    --data-dir "$DENTE_DATA_DIR" \
    --log-dir "$DENTE_LOG_DIR" \
    --env-file "$DENTE_ENV_FILE" \
    --mode "$NODE_ROLE" \
    --ram-tier "$RAM_TIER"

# 5. Database preflight (solo_local / server_host)
printf '\n%b\n' "${CYAN}[5/6] Executing database preflight & crash recovery...${RESET}"
PREFLIGHT_SCRIPT="$SCRIPT_DIR/db-preflight.sh"
chmod +x "$PREFLIGHT_SCRIPT"
if [[ "$NODE_ROLE" == "solo_local" || "$NODE_ROLE" == "server_host" ]]; then
    bash "$PREFLIGHT_SCRIPT" \
        --start \
        --mode "$NODE_ROLE" \
        --ram-tier "$RAM_TIER" \
        --env-file "$DENTE_ENV_FILE" \
        --data-dir "$PG_DATA_DIR"
else
    echo " • Local DB preflight skipped for role '$NODE_ROLE'."
fi

# 6. LaunchAgent registration
printf '\n%b\n' "${CYAN}[6/6] Installing macOS LaunchAgent service...${RESET}"
LAUNCH_AGENTS_DIR="$HOME/Library/LaunchAgents"
mkdir -p "$LAUNCH_AGENTS_DIR"
TARGET_PLIST="$LAUNCH_AGENTS_DIR/com.dente.crm.plist"
SERVICE_NAME="com.dente.crm"
RUNNER_SCRIPT="$SCRIPT_DIR/service-runner.sh"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
chmod +x "$RUNNER_SCRIPT"

LAN_HTTPS_ENABLED="0"
LAN_HTTPS_HOST="127.0.0.1"
if [[ "$NODE_ROLE" == "server_host" ]]; then
    LAN_HTTPS_ENABLED="1"
    LAN_HTTPS_HOST="0.0.0.0"
fi

cat <<EOF > "$TARGET_PLIST"
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>${SERVICE_NAME}</string>
    <key>ProgramArguments</key>
    <array>
        <string>/bin/bash</string>
        <string>${RUNNER_SCRIPT}</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <dict>
        <key>SuccessfulExit</key>
        <false/>
    </dict>
    <key>ThrottleInterval</key>
    <integer>5</integer>
    <key>WorkingDirectory</key>
    <string>${REPO_ROOT}</string>
    <key>EnvironmentVariables</key>
    <dict>
        <key>PATH</key>
        <string>${BREW_PREFIX}/bin:${BREW_PREFIX}/sbin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
        <key>NODE_ENV</key>
        <string>production</string>
        <key>NODE_OPTIONS</key>
        <string>--max-old-space-size=${NODE_MAX_OLD_SPACE_MB}</string>
        <key>DENTE_NODE_ROLE</key>
        <string>${NODE_ROLE}</string>
        <key>DENTE_MEMORY_TIER</key>
        <string>${RAM_TIER}</string>
        <key>API_HOST</key>
        <string>127.0.0.1</string>
        <key>PORT</key>
        <string>4100</string>
        <key>API_PORT</key>
        <string>4100</string>
        <key>DENTE_LAN_HTTPS_ENABLED</key>
        <string>${LAN_HTTPS_ENABLED}</string>
        <key>DENTE_LAN_HTTPS_HOST</key>
        <string>${LAN_HTTPS_HOST}</string>
        <key>DENTE_LAN_HTTPS_PORT</key>
        <string>4443</string>
        <key>DENTE_UDP_DISCOVERY_PORT</key>
        <string>4101</string>
        <key>DENTE_MDNS_PORT</key>
        <string>5353</string>
        <key>DENTE_PG_HOST</key>
        <string>127.0.0.1</string>
        <key>DENTE_APP_SUPPORT</key>
        <string>${DENTE_APP_SUPPORT}</string>
        <key>DENTE_DATA_DIR</key>
        <string>${DENTE_DATA_DIR}</string>
        <key>DENTE_ENV_FILE</key>
        <string>${DENTE_ENV_FILE}</string>
        <key>DENTE_LOG_DIR</key>
        <string>${DENTE_LOG_DIR}</string>
    </dict>
    <key>StandardOutPath</key>
    <string>${DENTE_LOG_DIR}/service.log</string>
    <key>StandardErrorPath</key>
    <string>${DENTE_LOG_DIR}/service-error.log</string>
    <key>ProcessType</key>
    <string>Interactive</string>
</dict>
</plist>
EOF

chmod 644 "$TARGET_PLIST"
launchctl bootout "gui/$USER_ID/$SERVICE_NAME" 2>/dev/null || true
launchctl unload "$TARGET_PLIST" 2>/dev/null || true
launchctl bootstrap "gui/$USER_ID" "$TARGET_PLIST" 2>/dev/null || \
    launchctl load -w "$TARGET_PLIST" 2>/dev/null || true

chmod +x "$SCRIPT_DIR/Dente.command" "$SCRIPT_DIR/manage-macos.sh" \
    "$SCRIPT_DIR/uninstall-macos.sh" "$SCRIPT_DIR/setup-dente-network-macos.sh"

if [[ -d "$HOME/Desktop" ]]; then
    ln -sf "$SCRIPT_DIR/Dente.command" "$HOME/Desktop/Dente CRM.command"
fi

printf '\n%b\n' "${GREEN}${BOLD}=================================================================${RESET}"
printf '%b\n' "${GREEN}${BOLD}DENTE Dental CRM installed on macOS (${NODE_ROLE} / ${RAM_TIER}).${RESET}"
printf '%b\n\n' "${GREEN}${BOLD}=================================================================${RESET}"
if [[ "$NODE_ROLE" == "server_host" ]]; then
    printf ' 1. Clinic LAN HTTPS : %bhttps://dente.local:4443%b (6-digit pairing PIN in Settings -> Network)\n' "$CYAN" "$RESET"
    printf ' 2. Local Loopback   : %bhttp://127.0.0.1:4100%b\n' "$CYAN" "$RESET"
    printf ' 3. Firewall Audit   : bash %s/setup-dente-network-macos.sh\n' "$SCRIPT_DIR"
else
    printf ' 1. Local Interface  : %bhttp://127.0.0.1:4100%b\n' "$CYAN" "$RESET"
fi
printf ' 4. Service Control  : %s/manage-macos.sh (status|start|stop|restart|logs|doctor)\n' "$SCRIPT_DIR"
exit 0
