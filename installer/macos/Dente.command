#!/usr/bin/env bash
# =============================================================================
# DENTE Dental CRM — macOS Desktop Launcher (Dente.command, 08V)
#
# Double-clickable from Finder or Desktop.
# 1. Checks if DENTE CRM is listening on HTTPS :4443 or loopback API :4100.
# 2. If stopped, starts the LaunchAgent service via manage-macos.sh.
# 3. Opens the default browser to https://localhost:4443 (or http://127.0.0.1:4100).
# =============================================================================

set -euo pipefail

printf '\e]2;DENTE Dental CRM\a'

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export PATH="/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/local/sbin:${PATH:-}:/usr/bin:/bin:/usr/sbin:/sbin"

DENTE_APP_SUPPORT="${DENTE_APP_SUPPORT:-$HOME/Library/Application Support/DenteCRM}"
DENTE_ENV_FILE="${DENTE_ENV_FILE:-$DENTE_APP_SUPPORT/dente.env}"

read_env_value() {
    local key="$1"
    local fallback="$2"
    if [[ -f "$DENTE_ENV_FILE" ]]; then
        local val
        val="$(grep -E "^${key}=" "$DENTE_ENV_FILE" 2>/dev/null | tail -n 1 | cut -d'=' -f2- | tr -d '[:space:]\r' || true)"
        if [[ -n "$val" ]]; then
            echo "$val"
            return 0
        fi
    fi
    echo "$fallback"
}

API_PORT="$(read_env_value "PORT" "4100")"
HTTPS_PORT="$(read_env_value "DENTE_LAN_HTTPS_PORT" "4443")"
HTTPS_ENABLED="$(read_env_value "DENTE_LAN_HTTPS_ENABLED" "1")"

is_port_listening() {
    local port="$1"
    if command -v lsof >/dev/null 2>&1; then
        lsof -iTCP:"$port" -sTCP:LISTEN -n -P >/dev/null 2>&1
        return $?
    elif command -v nc >/dev/null 2>&1; then
        nc -z -w 1 127.0.0.1 "$port" >/dev/null 2>&1
        return $?
    fi
    return 1
}

if is_port_listening "$HTTPS_PORT" || is_port_listening "$API_PORT"; then
    echo "DENTE Dental CRM is already running."
else
    echo "Starting DENTE Dental CRM background service..."
    if [[ -f "$SCRIPT_DIR/manage-macos.sh" ]]; then
        bash "$SCRIPT_DIR/manage-macos.sh" start
    else
        echo "Error: manage-macos.sh not found at $SCRIPT_DIR." >&2
        exit 1
    fi
fi

if [[ "$HTTPS_ENABLED" != "0" ]] && is_port_listening "$HTTPS_PORT"; then
    TARGET_URL="https://localhost:${HTTPS_PORT}"
else
    TARGET_URL="http://127.0.0.1:${API_PORT}"
fi

echo "Opening DENTE Dental CRM: ${TARGET_URL}"
open "$TARGET_URL"
exit 0
