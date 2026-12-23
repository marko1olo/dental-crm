#!/usr/bin/env bash
# =============================================================================
# DENTE Dental CRM — Service Management Console (macOS, 08V)
#
# Commands:
#   ./manage-macos.sh status   - Check HTTPS :4443, API :4100, PG18, and LaunchAgent
#   ./manage-macos.sh start    - Run preflight and start LaunchAgent
#   ./manage-macos.sh stop     - Stop LaunchAgent and local PostgreSQL 18
#   ./manage-macos.sh restart  - Restart DENTE CRM stack cleanly
#   ./manage-macos.sh logs     - Stream logs from ~/Library/Logs/DenteCRM
#   ./manage-macos.sh doctor   - Run environment, RAM-tier, TLS & port diagnostics
# =============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export PATH="/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/local/sbin:${PATH:-}:/usr/bin:/bin:/usr/sbin:/sbin"

DENTE_APP_SUPPORT="${DENTE_APP_SUPPORT:-$HOME/Library/Application Support/DenteCRM}"
DENTE_DATA_DIR="${DENTE_DATA_DIR:-$DENTE_APP_SUPPORT/data}"
PG_DATA_DIR="${PG_DATA_DIR:-$DENTE_DATA_DIR/pg18}"
DENTE_LOG_DIR="${DENTE_LOG_DIR:-$HOME/Library/Logs/DenteCRM}"
DENTE_ENV_FILE="${DENTE_ENV_FILE:-$DENTE_APP_SUPPORT/dente.env}"
PLIST_FILE="$HOME/Library/LaunchAgents/com.dente.crm.plist"
SERVICE_NAME="com.dente.crm"

GREEN="\033[0;32m"
YELLOW="\033[0;33m"
RED="\033[0;31m"
CYAN="\033[0;36m"
BOLD="\033[1m"
RESET="\033[0m"

print_header() {
    printf '%b\n' "${CYAN}${BOLD}=================================================================${RESET}"
    printf '%b\n' "${CYAN}${BOLD}           DENTE Dental CRM — macOS Service Manager (08V)        ${RESET}"
    printf '%b\n' "${CYAN}${BOLD}=================================================================${RESET}"
}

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

get_active_pg_port() {
    local pg_port
    pg_port="$(read_env_value "PGPORT" "")"
    if [[ -n "$pg_port" ]]; then
        echo "$pg_port"
        return 0
    fi
    echo "5432"
}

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

cmd_status() {
    print_header
    local node_role api_port https_port https_enabled pg_port
    node_role="$(read_env_value "DENTE_NODE_ROLE" "server_host")"
    api_port="$(read_env_value "PORT" "4100")"
    https_port="$(read_env_value "DENTE_LAN_HTTPS_PORT" "4443")"
    https_enabled="$(read_env_value "DENTE_LAN_HTTPS_ENABLED" "1")"
    pg_port="$(get_active_pg_port)"

    printf '\n%b\n\n' "${BOLD}System & Service Status (Role: ${node_role}):${RESET}"

    local launchd_status="${RED}Not Registered${RESET}"
    local launchd_line=""
    launchd_line="$(launchctl list 2>/dev/null | grep -F "$SERVICE_NAME" | head -n 1 || true)"
    if [[ -n "$launchd_line" ]]; then
        local launchd_pid
        launchd_pid="$(printf '%s\n' "$launchd_line" | awk '{print $1}')"
        if [[ "$launchd_pid" =~ ^[0-9]+$ ]]; then
            launchd_status="${GREEN}Running (PID: ${launchd_pid})${RESET}"
        else
            launchd_status="${YELLOW}Loaded (Idle / Restarting)${RESET}"
        fi
    elif [[ -f "$PLIST_FILE" ]]; then
        launchd_status="${YELLOW}Plist installed but unloaded${RESET}"
    fi
    printf ' • LaunchAgent (%s) : %b\n' "$SERVICE_NAME" "$launchd_status"

    if [[ "$node_role" == "solo_local" || "$node_role" == "server_host" ]]; then
        local pg_status="${RED}Offline${RESET}"
        if is_port_listening "$pg_port"; then
            if command -v pg_isready >/dev/null 2>&1 && pg_isready -h 127.0.0.1 -p "$pg_port" >/dev/null 2>&1; then
                pg_status="${GREEN}Online (127.0.0.1:${pg_port}, Ready)${RESET}"
            else
                pg_status="${YELLOW}Listening on 127.0.0.1:${pg_port}${RESET}"
            fi
        fi
        printf ' • PostgreSQL 18                : %b\n' "$pg_status"
    else
        printf ' • PostgreSQL 18                : %bNot used in %s mode%b\n' "$CYAN" "$node_role" "$RESET"
    fi

    local api_status="${RED}Offline${RESET}"
    if is_port_listening "$api_port"; then
        local http_code
        http_code="$(curl -s -o /dev/null -w "%{http_code}" --max-time 2 "http://127.0.0.1:${api_port}/api/health" || true)"
        if [[ "$http_code" == "200" ]]; then
            api_status="${GREEN}Online (http://127.0.0.1:${api_port}, HTTP 200)${RESET}"
        else
            api_status="${YELLOW}Listening (127.0.0.1:${api_port}, HTTP ${http_code})${RESET}"
        fi
    fi
    printf ' • Loopback API (:%s)          : %b\n' "$api_port" "$api_status"

    if [[ "$https_enabled" != "0" ]]; then
        local https_status="${RED}Offline${RESET}"
        if is_port_listening "$https_port"; then
            https_status="${GREEN}Online (https://dente.local:${https_port})${RESET}"
        fi
        printf ' • Clinic LAN HTTPS (:%s)      : %b\n' "$https_port" "$https_status"
    fi

    printf '\n%b\n' "${CYAN}Access Links:${RESET}"
    if [[ "$https_enabled" != "0" ]]; then
        printf ' • Clinic LAN HTTPS : https://dente.local:%s\n' "$https_port"
        printf ' • Local HTTPS      : https://localhost:%s\n' "$https_port"
    fi
    printf ' • Loopback API     : http://127.0.0.1:%s\n' "$api_port"
    printf ' • Log Directory    : %s/\n\n' "$DENTE_LOG_DIR"
}

cmd_start() {
    print_header
    local node_role api_port https_port https_enabled
    node_role="$(read_env_value "DENTE_NODE_ROLE" "server_host")"
    api_port="$(read_env_value "PORT" "4100")"
    https_port="$(read_env_value "DENTE_LAN_HTTPS_PORT" "4443")"
    https_enabled="$(read_env_value "DENTE_LAN_HTTPS_ENABLED" "1")"

    printf '\n%b\n' "${CYAN}[1/3] Database preflight...${RESET}"
    if [[ "$node_role" == "solo_local" || "$node_role" == "server_host" ]] && [[ -f "$SCRIPT_DIR/db-preflight.sh" ]]; then
        bash "$SCRIPT_DIR/db-preflight.sh" --start --mode "$node_role" --env-file "$DENTE_ENV_FILE"
    fi

    printf '%b\n' "${CYAN}[2/3] Checking LaunchAgent plist...${RESET}"
    if [[ ! -f "$PLIST_FILE" && -f "$SCRIPT_DIR/install-macos.sh" ]]; then
        bash "$SCRIPT_DIR/install-macos.sh" --mode "$node_role" --non-interactive
        return 0
    fi

    printf '%b\n' "${CYAN}[3/3] Activating LaunchAgent service...${RESET}"
    local user_id
    user_id="$(id -u)"
    if launchctl list 2>/dev/null | grep -Fq "$SERVICE_NAME"; then
        launchctl kickstart -k "gui/${user_id}/${SERVICE_NAME}" 2>/dev/null || {
            launchctl stop "$SERVICE_NAME" 2>/dev/null || true
            launchctl start "$SERVICE_NAME" 2>/dev/null || true
        }
    else
        launchctl bootstrap "gui/${user_id}" "$PLIST_FILE" 2>/dev/null || \
            launchctl load -w "$PLIST_FILE" 2>/dev/null || true
    fi

    local check_port="$api_port"
    if [[ "$https_enabled" != "0" ]]; then
        check_port="$https_port"
    fi

    printf 'Waiting for DENTE server on port %s' "$check_port"
    local count=0
    local is_ready=false
    while [[ "$count" -lt 15 ]]; do
        if is_port_listening "$check_port" || is_port_listening "$api_port"; then
            is_ready=true
            break
        fi
        printf '.'
        sleep 1
        count=$((count + 1))
    done
    printf '\n'

    if [[ "$is_ready" == "true" ]]; then
        printf '%bDENTE Dental CRM is running.%b\n' "${GREEN}${BOLD}" "$RESET"
        if [[ "$https_enabled" != "0" ]]; then
            printf 'Open browser: https://localhost:%s\n' "$https_port"
        else
            printf 'Open browser: http://127.0.0.1:%s\n' "$api_port"
        fi
    else
        printf '%bService started, but port %s did not respond within 15s. Check %s/service.log%b\n' \
            "$YELLOW" "$check_port" "$DENTE_LOG_DIR" "$RESET"
    fi
}

cmd_stop() {
    print_header
    local user_id
    user_id="$(id -u)"

    printf '\n%b\n' "${CYAN}[1/2] Stopping LaunchAgent service...${RESET}"
    launchctl bootout "gui/${user_id}/${SERVICE_NAME}" 2>/dev/null || \
        launchctl stop "$SERVICE_NAME" 2>/dev/null || \
        launchctl unload "$PLIST_FILE" 2>/dev/null || true

    local stray_pids
    stray_pids="$(pgrep -f "service-bootstrap.mjs" 2>/dev/null || true)"
    if [[ -n "$stray_pids" ]]; then
        # shellcheck disable=SC2086
        kill $stray_pids 2>/dev/null || true
    fi

    printf '%b\n' "${CYAN}[2/2] Stopping local PostgreSQL 18 gracefully...${RESET}"
    if command -v pg_ctl >/dev/null 2>&1 && [[ -d "$PG_DATA_DIR" ]]; then
        pg_ctl -D "$PG_DATA_DIR" stop -m fast 2>/dev/null || true
    fi
    printf '%bDENTE CRM services stopped.%b\n' "${GREEN}${BOLD}" "$RESET"
}

cmd_restart() {
    cmd_stop
    sleep 2
    cmd_start
}

cmd_logs() {
    print_header
    local log_files=()
    local candidate
    for candidate in service.log service-error.log db-preflight.log postgres.log; do
        if [[ -f "$DENTE_LOG_DIR/$candidate" ]]; then
            log_files+=("$DENTE_LOG_DIR/$candidate")
        fi
    done
    if [[ ${#log_files[@]} -eq 0 ]]; then
        echo "No log files found yet in $DENTE_LOG_DIR."
        exit 0
    fi
    tail -f -n 50 "${log_files[@]}"
}

cmd_doctor() {
    print_header
    local node_role ram_tier pg_port ca_cert
    node_role="$(read_env_value "DENTE_NODE_ROLE" "server_host")"
    ram_tier="$(read_env_value "DENTE_MEMORY_TIER" "auto")"
    pg_port="$(get_active_pg_port)"
    ca_cert="$DENTE_APP_SUPPORT/lan-tls/ca-cert.pem"

    printf '\n1. Host & Topology:\n'
    printf '   • macOS Version : %s (%s)\n' "$(sw_vers -productVersion 2>/dev/null || echo 'Unknown')" "$(uname -m)"
    printf '   • Topology Role : %s\n' "$node_role"
    printf '   • RAM Tier      : %s\n' "$ram_tier"
    printf '2. Runtimes:\n'
    printf '   • node          : %s\n' "$(command -v node 2>/dev/null || echo 'not found')"
    printf '   • pg_isready    : %s (target 127.0.0.1:%s)\n' "$(command -v pg_isready 2>/dev/null || echo 'not found')" "$pg_port"
    printf '3. LAN TLS & Ports (08V):\n'
    printf '   • Local Root CA : %s\n' "$([[ -f "$ca_cert" ]] && echo "present ($ca_cert)" || echo "not generated yet")"
    printf '   • HTTPS :4443   : %s\n' "$(is_port_listening 4443 && echo 'listening' || echo 'offline')"
    printf '   • API   :4100   : %s\n' "$(is_port_listening 4100 && echo 'listening' || echo 'offline')"
    printf '   • Discovery UDP : 4101 / mDNS UDP 5353\n'
}

case "${1:-status}" in
    status)  cmd_status ;;
    start)   cmd_start ;;
    stop)    cmd_stop ;;
    restart) cmd_restart ;;
    logs)    cmd_logs ;;
    doctor)  cmd_doctor ;;
    help|--help|-h)
        print_header
        echo "Usage: ./manage-macos.sh [status|start|stop|restart|logs|doctor]"
        ;;
    *)
        echo "Unknown command: $1" >&2
        exit 1
        ;;
esac
