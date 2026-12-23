#!/usr/bin/env bash
# =============================================================================
# DENTE Dental CRM — Linux Service Management Console (systemd, 08V)
#
# Commands:
#   ./manage-linux.sh status   - Check systemd unit, PG18, API :4100, HTTPS :4443
#   ./manage-linux.sh start    - Start dente-crm.service
#   ./manage-linux.sh stop     - Stop dente-crm.service
#   ./manage-linux.sh restart  - Restart dente-crm.service
#   ./manage-linux.sh logs     - Follow systemd journal logs
#   ./manage-linux.sh doctor   - Run RAM, disk, port, firewall, Avahi & TLS diagnostics
# =============================================================================

set -euo pipefail

SERVICE_NAME="dente-crm.service"
DENTE_CONFIG_DIR="${DENTE_CONFIG_DIR:-/etc/dente}"
DENTE_DATA_DIR="${DENTE_DATA_DIR:-/var/lib/dente}"
DENTE_ENV_FILE="${DENTE_ENV_FILE:-$DENTE_CONFIG_DIR/dente.env}"

read_env_value() {
    local key="$1"
    local fallback="$2"
    if [[ -r "$DENTE_ENV_FILE" ]]; then
        local val
        val="$(grep -E "^${key}=" "$DENTE_ENV_FILE" 2>/dev/null | tail -n 1 | cut -d'=' -f2- | tr -d '[:space:]\r' || true)"
        if [[ -n "$val" ]]; then
            echo "$val"
            return 0
        fi
    fi
    echo "$fallback"
}

is_port_listening() {
    local port="$1"
    if command -v ss >/dev/null 2>&1; then
        ss -tlnH "sport = :${port}" 2>/dev/null | grep -q .
        return $?
    elif command -v nc >/dev/null 2>&1; then
        nc -z -w 1 127.0.0.1 "$port" >/dev/null 2>&1
        return $?
    fi
    return 1
}

cmd_status() {
    local node_role api_port https_port pg_port
    node_role="$(read_env_value "DENTE_NODE_ROLE" "server_host")"
    api_port="$(read_env_value "PORT" "4100")"
    https_port="$(read_env_value "DENTE_LAN_HTTPS_PORT" "4443")"
    pg_port="$(read_env_value "PGPORT" "5432")"

    echo "=== DENTE Dental CRM Status (Linux / Role: ${node_role}) ==="
    if command -v systemctl >/dev/null 2>&1; then
        systemctl status "$SERVICE_NAME" --no-pager -l || true
    fi
    echo ""
    printf ' • Loopback API :%s : %s\n' "$api_port" "$(is_port_listening "$api_port" && echo 'LISTENING' || echo 'OFFLINE')"
    printf ' • LAN HTTPS    :%s : %s\n' "$https_port" "$(is_port_listening "$https_port" && echo 'LISTENING' || echo 'OFFLINE')"
    if [[ "$node_role" == "solo_local" || "$node_role" == "server_host" ]]; then
        printf ' • PostgreSQL   :%s : %s\n' "$pg_port" "$(is_port_listening "$pg_port" && echo 'LISTENING (127.0.0.1)' || echo 'OFFLINE')"
    fi
}

cmd_start() {
    systemctl start "$SERVICE_NAME"
    echo "Started $SERVICE_NAME."
}

cmd_stop() {
    systemctl stop "$SERVICE_NAME"
    echo "Stopped $SERVICE_NAME."
}

cmd_restart() {
    systemctl restart "$SERVICE_NAME"
    echo "Restarted $SERVICE_NAME."
}

cmd_logs() {
    journalctl -u "$SERVICE_NAME" -n 100 -f
}

cmd_doctor() {
    local node_role ram_tier pg_port ca_cert total_mb avail_mb
    node_role="$(read_env_value "DENTE_NODE_ROLE" "server_host")"
    ram_tier="$(read_env_value "DENTE_MEMORY_TIER" "auto")"
    pg_port="$(read_env_value "PGPORT" "5432")"
    ca_cert="$DENTE_CONFIG_DIR/lan-tls/ca-cert.pem"
    total_mb="$(free -m 2>/dev/null | awk '/^Mem:/ {print $2}' || echo 0)"
    avail_mb="$(df -Pm "$DENTE_DATA_DIR" 2>/dev/null | awk 'NR==2 {print $4}' || echo 0)"

    echo "=== DENTE Dental CRM Linux Doctor (08V) ==="
    echo "1. System       : $(uname -srm)"
    echo "2. RAM / Tier   : ${total_mb} MB / ${ram_tier}"
    echo "3. Free Disk    : ${avail_mb} MB on ${DENTE_DATA_DIR}"
    echo "4. Node Role    : ${node_role}"
    echo "5. Local Root CA: $([[ -f "$ca_cert" ]] && echo "present ($ca_cert)" || echo "missing")"
    echo "6. Avahi mDNS   : $(systemctl is-active avahi-daemon 2>/dev/null || echo 'inactive/not-installed')"
    echo "7. Ports        : HTTPS :4443 ($(is_port_listening 4443 && echo 'up' || echo 'down')), API :4100 ($(is_port_listening 4100 && echo 'up' || echo 'down')), PG :${pg_port} ($(is_port_listening "$pg_port" && echo 'up' || echo 'down'))"
}

case "${1:-status}" in
    status)  cmd_status ;;
    start)   cmd_start ;;
    stop)    cmd_stop ;;
    restart) cmd_restart ;;
    logs)    cmd_logs ;;
    doctor)  cmd_doctor ;;
    help|--help|-h)
        echo "Usage: sudo ./manage-linux.sh [status|start|stop|restart|logs|doctor]"
        ;;
    *)
        echo "Unknown command: $1" >&2
        exit 1
        ;;
esac
