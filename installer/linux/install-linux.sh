#!/usr/bin/env bash
# =============================================================================
# DENTE Dental CRM — Production Linux Installer (Ubuntu / Debian / Astra / ALT / RHEL)
#
# Idempotent, clean systemd installation (08V):
# - Supports --mode solo_local | server_host | client_workstation | cloud_saas
# - Adaptive RAM profiles: potato (4 GB) | standard (8 GB) | pro (16+ GB)
# - Creates dedicated system user `dente`, clean dirs `/etc/dente`, `/var/lib/dente`, `/var/log/dente`
# - Generates `dente.env` (`0600`) and Local Root CA + Auto-SAN Leaf TLS (`lan-tls/`)
# - Registers hardened `dente-crm.service` + RAM drop-in `/etc/systemd/system/dente-crm.service.d/memory.conf`
# =============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEFAULT_APP_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"

NODE_ROLE="server_host"
RAM_TIER=""
APP_DIR="$DEFAULT_APP_DIR"
SKIP_FIREWALL=false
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
        --app-dir)
            APP_DIR="$2"
            shift 2
            ;;
        --skip-firewall)
            SKIP_FIREWALL=true
            shift
            ;;
        --non-interactive|-y)
            NON_INTERACTIVE=true
            shift
            ;;
        --help|-h)
            echo "Usage: sudo bash $0 [--mode solo_local|server_host|client_workstation|cloud_saas] [--ram-tier potato|standard|pro] [--app-dir <path>] [--skip-firewall] [--non-interactive]"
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

if [[ "$(id -u)" -ne 0 ]]; then
    echo "Error: run install-linux.sh with root privileges (sudo bash $0 ...)." >&2
    exit 1
fi

DENTE_USER="dente"
DENTE_GROUP="dente"
DENTE_CONFIG_DIR="/etc/dente"
DENTE_DATA_DIR="/var/lib/dente"
PG_DATA_DIR="$DENTE_DATA_DIR/pg18"
DENTE_LOG_DIR="/var/log/dente"
DENTE_ENV_FILE="$DENTE_CONFIG_DIR/dente.env"

# 1. Detect RAM profile automatically
TOTAL_MEM_MB="$(free -m 2>/dev/null | awk '/^Mem:/ {print $2}' || echo 8192)"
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
    potato)
        MEM_HIGH="900M"
        MEM_MAX="1200M"
        ;;
    standard)
        MEM_HIGH="1280M"
        MEM_MAX="1600M"
        ;;
    pro)
        MEM_HIGH="1800M"
        MEM_MAX="2200M"
        ;;
    *)
        echo "Error: invalid --ram-tier '$RAM_TIER'. Expected potato, standard, or pro." >&2
        exit 1
        ;;
esac

echo "[1/6] Auditing Node.js (>= 20) and system environment..."
if ! command -v node >/dev/null 2>&1; then
    echo "Error: Node.js 20+ not found. Install Node.js LTS before running this installer." >&2
    exit 1
fi
NODE_BIN="$(command -v node)"
NODE_MAJOR="$(node -v | tr -d 'v' | cut -d'.' -f1)"
if [[ "$NODE_MAJOR" -lt 20 ]]; then
    echo "Error: Node.js >= 20 is required (found $(node -v))." >&2
    exit 1
fi
echo " • Node.js          : $(node -v) ($NODE_BIN)"
echo " • Mode / RAM Tier  : $NODE_ROLE / $RAM_TIER (${TOTAL_MEM_MB} MB)"
echo " • Non-Interactive  : $NON_INTERACTIVE"

# 2. Create dedicated system user `dente` (no root execution of application)
echo "[2/6] Ensuring dedicated system user '$DENTE_USER' and clean directories..."
if ! id -u "$DENTE_USER" >/dev/null 2>&1; then
    useradd --system --no-create-home --shell /usr/sbin/nologin --comment "DENTE Dental CRM Service" "$DENTE_USER"
fi

mkdir -p "$DENTE_CONFIG_DIR/lan-tls" \
    "$DENTE_DATA_DIR/storage/documents" \
    "$DENTE_DATA_DIR/storage/attachments" \
    "$DENTE_DATA_DIR/backups" \
    "$DENTE_LOG_DIR"

chown -R "${DENTE_USER}:${DENTE_GROUP}" "$DENTE_CONFIG_DIR" "$DENTE_DATA_DIR" "$DENTE_LOG_DIR"
chmod 750 "$DENTE_CONFIG_DIR" "$DENTE_DATA_DIR" "$DENTE_LOG_DIR"
chmod 700 "$DENTE_CONFIG_DIR/lan-tls"

# 3. Generate dente.env (`0600`) & Local Root CA / Auto-SAN Leaf TLS
echo "[3/6] Initializing dente.env and clinic LAN TLS certificates..."
"$NODE_BIN" "$SCRIPT_DIR/service-bootstrap.mjs" \
    --init-env \
    --config-dir "$DENTE_CONFIG_DIR" \
    --data-dir "$DENTE_DATA_DIR" \
    --log-dir "$DENTE_LOG_DIR" \
    --env-file "$DENTE_ENV_FILE" \
    --mode "$NODE_ROLE" \
    --ram-tier "$RAM_TIER"

chown -R "${DENTE_USER}:${DENTE_GROUP}" "$DENTE_CONFIG_DIR"
chmod 600 "$DENTE_ENV_FILE"

# 4. Run database preflight for solo_local / server_host
echo "[4/6] Executing PostgreSQL 18 preflight..."
chmod +x "$SCRIPT_DIR/db-preflight.sh" "$SCRIPT_DIR/setup-dente-network-linux.sh" \
    "$SCRIPT_DIR/manage-linux.sh" "$SCRIPT_DIR/uninstall-linux.sh"

if [[ "$NODE_ROLE" == "solo_local" || "$NODE_ROLE" == "server_host" ]]; then
    su -s /bin/bash "$DENTE_USER" -c \
        'bash "$1" --start --mode "$2" --ram-tier "$3" --env-file "$4" --data-dir "$5"' \
        -- _ "$SCRIPT_DIR/db-preflight.sh" "$NODE_ROLE" "$RAM_TIER" "$DENTE_ENV_FILE" "$PG_DATA_DIR"
else
    echo " • Local PostgreSQL 18 skipped for role '$NODE_ROLE'."
fi

# 5. Install hardened systemd unit + RAM drop-in
echo "[5/6] Installing hardened systemd service unit..."
UNIT_DEST="/etc/systemd/system/dente-crm.service"
DROPIN_DIR="/etc/systemd/system/dente-crm.service.d"
mkdir -p "$DROPIN_DIR"

sed \
    -e "s|/opt/dente-crm|${APP_DIR}|g" \
    -e "s|/usr/bin/node|${NODE_BIN}|g" \
    "$SCRIPT_DIR/dente-crm.service" > "$UNIT_DEST"
chmod 644 "$UNIT_DEST"

cat <<EOF > "$DROPIN_DIR/memory.conf"
[Service]
MemoryHigh=${MEM_HIGH}
MemoryMax=${MEM_MAX}
EOF
chmod 644 "$DROPIN_DIR/memory.conf"

if command -v systemctl >/dev/null 2>&1; then
    systemctl daemon-reload
    systemctl enable --now dente-crm.service
fi

# 6. Configure clinic LAN firewall, Avahi mDNS & Root CA trust (server_host)
echo "[6/6] Configuring LAN network & trust store..."
if [[ "$NODE_ROLE" == "server_host" && "$SKIP_FIREWALL" == "false" ]]; then
    bash "$SCRIPT_DIR/setup-dente-network-linux.sh" --ca-cert "$DENTE_CONFIG_DIR/lan-tls/ca-cert.pem"
else
    echo " • Firewall LAN opening skipped (mode=$NODE_ROLE, skip_firewall=$SKIP_FIREWALL)."
fi

echo ""
echo "================================================================="
echo "DENTE Dental CRM installed on Linux (${NODE_ROLE} / ${RAM_TIER})."
echo "================================================================="
if [[ "$NODE_ROLE" == "server_host" ]]; then
    echo " 1. Clinic LAN HTTPS : https://dente.local:4443"
    echo " 2. Local Loopback   : http://127.0.0.1:4100"
    echo " 3. Pairing PIN      : Open Settings -> Network to view the 6-digit pairing PIN"
    echo " 4. Local Root CA    : $DENTE_CONFIG_DIR/lan-tls/ca-cert.pem"
else
    echo " 1. Local Interface  : http://127.0.0.1:4100"
fi
echo " 5. Hardware Agent   : Install dente-hw-agent (127.0.0.1:4190) on workstations with KKT/RVG"
echo " 6. Service Control  : sudo $SCRIPT_DIR/manage-linux.sh status|logs|doctor"
exit 0
