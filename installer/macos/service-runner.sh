#!/usr/bin/env bash
# =============================================================================
# DENTE Dental CRM — macOS Launchd Service Runner (08V)
#
# Executed by launchd via com.dente.crm.plist.
# Standardizes Homebrew PATH, loads dente.env (including RAM-tier NODE_OPTIONS),
# runs db-preflight.sh for local-DB roles, and boots service-bootstrap.mjs.
# =============================================================================

set -euo pipefail

# 1. Standardize PATH across Apple Silicon (/opt/homebrew) and Intel (/usr/local)
export PATH="/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/local/sbin:${PATH:-}:/usr/bin:/bin:/usr/sbin:/sbin"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DENTE_APP_SUPPORT="${DENTE_APP_SUPPORT:-$HOME/Library/Application Support/DenteCRM}"
DENTE_LOG_DIR="${DENTE_LOG_DIR:-$HOME/Library/Logs/DenteCRM}"
DENTE_ENV_FILE="${DENTE_ENV_FILE:-$DENTE_APP_SUPPORT/dente.env}"

mkdir -p "$DENTE_LOG_DIR" "$DENTE_APP_SUPPORT"
RUNNER_LOG="$DENTE_LOG_DIR/service.log"

log() {
    local timestamp
    timestamp="$(date "+%Y-%m-%d %H:%M:%S")"
    printf '[%s] [RUNNER] %s\n' "$timestamp" "$1" | tee -a "$RUNNER_LOG"
}

read_env_value() {
    local key="$1"
    if [[ -f "$DENTE_ENV_FILE" ]]; then
        grep -E "^${key}=" "$DENTE_ENV_FILE" 2>/dev/null | tail -n 1 | cut -d'=' -f2- | tr -d '\r' || true
    fi
}

log "Starting DENTE CRM macOS service runner (08V)..."
log "Script directory: $SCRIPT_DIR"

# 2. Propagate safe runtime settings from dente.env (without echoing secrets)
NODE_ROLE_FROM_ENV="$(read_env_value "DENTE_NODE_ROLE")"
DENTE_NODE_ROLE="${DENTE_NODE_ROLE:-${NODE_ROLE_FROM_ENV:-server_host}}"
export DENTE_NODE_ROLE

NODE_OPTIONS_FROM_ENV="$(read_env_value "NODE_OPTIONS")"
if [[ -z "${NODE_OPTIONS:-}" && -n "$NODE_OPTIONS_FROM_ENV" ]]; then
    export NODE_OPTIONS="$NODE_OPTIONS_FROM_ENV"
fi
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=1024}"

# 3. Locate Node.js runtime (>= 20)
NODE_BIN=""
if command -v node >/dev/null 2>&1; then
    NODE_BIN="$(command -v node)"
elif [[ -x "/opt/homebrew/bin/node" ]]; then
    NODE_BIN="/opt/homebrew/bin/node"
elif [[ -x "/usr/local/bin/node" ]]; then
    NODE_BIN="/usr/local/bin/node"
fi

if [[ -z "$NODE_BIN" ]]; then
    log "FATAL: Node.js binary not found. Install Node.js LTS via Homebrew (brew install node)."
    exit 1
fi

log "Using Node.js: $NODE_BIN ($("$NODE_BIN" -v)) | Role: $DENTE_NODE_ROLE | NODE_OPTIONS: $NODE_OPTIONS"

# 4. Execute PostgreSQL Preflight & Blackout Recovery (solo_local / server_host only)
if [[ "$DENTE_NODE_ROLE" == "solo_local" || "$DENTE_NODE_ROLE" == "server_host" ]]; then
    PREFLIGHT_SCRIPT="$SCRIPT_DIR/db-preflight.sh"
    if [[ -f "$PREFLIGHT_SCRIPT" ]]; then
        log "Running database preflight..."
        bash "$PREFLIGHT_SCRIPT" --start --env-file "$DENTE_ENV_FILE" 2>&1 | tee -a "$RUNNER_LOG"
    fi
else
    log "Skipping local PostgreSQL startup for node role '$DENTE_NODE_ROLE'."
fi

# 5. Launch Service Bootstrap Engine
BOOTSTRAP_SCRIPT="$SCRIPT_DIR/service-bootstrap.mjs"
if [[ ! -f "$BOOTSTRAP_SCRIPT" ]]; then
    log "FATAL: Bootstrap engine not found at $BOOTSTRAP_SCRIPT"
    exit 1
fi

log "Launching DENTE Bootstrap Engine (HTTPS :4443 / Loopback API :4100)..."
exec "$NODE_BIN" "$BOOTSTRAP_SCRIPT"
