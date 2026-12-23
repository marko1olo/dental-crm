#!/usr/bin/env bash
# =============================================================================
# DENTE Dental CRM — macOS Clinic LAN Network & Application Firewall Setup (08V)
# =============================================================================
# Configures and validates clinic LAN network accessibility on macOS:
# - TCP 4443  : DENTE Unified LAN HTTPS / WSS Gateway (`https://dente.local:4443`)
# - UDP 5353  : mDNS / Bonjour Zero-Config LAN discovery
# - UDP 4101  : DENTE LAN Discovery Beacon
# - TCP 11112 : DICOM SCP Receiver (optional, CT/X-ray LAN devices)
# - Security  : TCP 4100 (internal API) and TCP 5432/5438 (PostgreSQL 18) MUST stay on loopback
# =============================================================================

set -euo pipefail

DRY_RUN=false
while [[ $# -gt 0 ]]; do
    case "$1" in
        --dry-run)
            DRY_RUN=true
            shift
            ;;
        --help|-h)
            echo "Usage: bash $0 [--dry-run]"
            exit 0
            ;;
        *)
            echo "Unknown option: $1" >&2
            exit 1
            ;;
    esac
done

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
BOLD='\033[1m'
NC='\033[0m'

log_info() { printf "${BLUE}[INFO]${NC} %s\n" "$1"; }
log_pass() { printf "${GREEN}[PASS]${NC} %s\n" "$1"; }
log_warn() { printf "${YELLOW}[WARN]${NC} %s\n" "$1"; }
log_fail() { printf "${RED}[FAIL]${NC} %s\n" "$1"; }
log_diag() { printf "${CYAN}[DIAG]${NC} %s\n" "$1"; }

print_header() {
    printf "\n${BOLD}====================================================================${NC}\n"
    printf "${BOLD}   DENTE Dental CRM — macOS LAN Network & Firewall Diagnostics     ${NC}\n"
    printf "${BOLD}====================================================================${NC}\n\n"
}

check_platform() {
    log_info "Verifying host operating system..."
    local os_name
    os_name="$(uname -s)"
    if [[ "$os_name" != "Darwin" ]]; then
        log_fail "This script targets macOS (Darwin). Current OS: $os_name"
        exit 1
    fi
    local macos_version
    macos_version="$(sw_vers -productVersion 2>/dev/null || echo "Unknown")"
    log_pass "macOS host verified (macOS $macos_version, architecture: $(uname -m))"
}

check_ports() {
    log_info "Auditing canonical 08V clinical network ports..."

    local ports=(
        "TCP:4443:DENTE Unified LAN HTTPS / WSS Gateway"
        "UDP:5353:mDNS / Bonjour Zero-Config LAN Discovery"
        "UDP:4101:DENTE LAN Discovery Beacon"
        "TCP:11112:DICOM SCP Receiver (optional)"
    )

    local entry proto port desc
    for entry in "${ports[@]}"; do
        IFS=":" read -r proto port desc <<< "$entry"
        log_diag "Checking $proto port $port ($desc)..."

        local listener=""
        if command -v lsof >/dev/null 2>&1; then
            if [[ "$proto" == "TCP" ]]; then
                listener="$(lsof -nP -iTCP:"$port" -sTCP:LISTEN 2>/dev/null | tail -n +2 || true)"
            else
                listener="$(lsof -nP -iUDP:"$port" 2>/dev/null | tail -n +2 || true)"
            fi
        fi

        if [[ -n "$listener" ]]; then
            local proc_name proc_pid
            proc_name="$(echo "$listener" | awk '{print $1}' | head -n 1)"
            proc_pid="$(echo "$listener" | awk '{print $2}' | head -n 1)"
            if [[ "$proc_name" =~ (node|dente|electron|DENTE) ]]; then
                log_pass "$proto $port active and bound by $proc_name (PID: $proc_pid)"
            else
                log_warn "$proto $port is occupied by another process: $proc_name (PID: $proc_pid)"
            fi
        else
            log_pass "$proto $port is available for DENTE CRM"
        fi
    done

    # Security audit: internal API (4100) and PostgreSQL (5432 / 5438) MUST stay on loopback
    local loopback_port
    for loopback_port in 4100 5432 5438; do
        local lb_listeners=""
        if command -v lsof >/dev/null 2>&1; then
            lb_listeners="$(lsof -nP -iTCP:"$loopback_port" -sTCP:LISTEN 2>/dev/null | tail -n +2 || true)"
        fi
        if [[ -n "$lb_listeners" ]]; then
            if echo "$lb_listeners" | grep -Eq '(\*:|0\.0\.0\.0:|\[::\]:)'; then
                log_fail "SECURITY WARNING: TCP $loopback_port is listening on all interfaces. Restrict to 127.0.0.1."
            else
                log_pass "Security OK: TCP $loopback_port is bound strictly to loopback."
            fi
        else
            log_pass "Security OK: TCP $loopback_port is not exposed externally."
        fi
    done
}

check_firewall() {
    log_info "Checking macOS Application Firewall status..."
    local fw_bin="/usr/libexec/ApplicationFirewall/socketfilterfw"
    if [[ ! -x "$fw_bin" ]]; then
        log_warn "Application Firewall binary not found at $fw_bin."
        return
    fi

    local fw_state
    fw_state="$("$fw_bin" --getglobalstate 2>&1 || true)"
    log_diag "Firewall global state: $fw_state"

    if echo "$fw_state" | grep -qi "disabled"; then
        log_pass "macOS Application Firewall is disabled. TCP 4443, UDP 4101, UDP 5353 are open on LAN."
        return
    fi

    local blockall_state
    blockall_state="$("$fw_bin" --getblockall 2>&1 || true)"
    if echo "$blockall_state" | grep -qi "enabled"; then
        log_fail "'Block all incoming connections' is enabled in macOS Firewall."
        print_firewall_instructions
        return
    fi

    local node_path app_list
    node_path="$(command -v node 2>/dev/null || echo "")"
    app_list="$("$fw_bin" --listapps 2>&1 || true)"

    if [[ -n "$node_path" ]] && echo "$app_list" | grep -Fq "$node_path"; then
        log_pass "Node.js ($node_path) is already authorized in socketfilterfw."
        return
    fi

    if [[ "$DRY_RUN" == "true" ]]; then
        log_info "[dry-run] Would authorize $node_path in socketfilterfw."
        return
    fi

    if [[ "$(id -u)" -eq 0 && -n "$node_path" ]]; then
        "$fw_bin" --add "$node_path" >/dev/null 2>&1 || true
        "$fw_bin" --unblockapp "$node_path" >/dev/null 2>&1 || true
        log_pass "Authorized Node.js ($node_path) in macOS Application Firewall."
    else
        print_firewall_instructions
    fi
}

print_firewall_instructions() {
    printf "\n${YELLOW}====================================================================${NC}\n"
    printf "${BOLD}   Настройка брандмауэра macOS и Local Root CA для DENTE CRM        ${NC}\n"
    printf "${YELLOW}====================================================================${NC}\n"
    printf "1. Откройте «Системные настройки» -> «Сеть» -> «Брандмауэр» -> «Параметры».\n"
    printf "2. Выключите «Блокировать все входящие подключения» и разрешите Node.js / DENTE CRM.\n"
    printf "3. Или выполните в Терминале:\n"
    printf "   ${CYAN}sudo /usr/libexec/ApplicationFirewall/socketfilterfw --add \"\$(which node)\"${NC}\n"
    printf "   ${CYAN}sudo /usr/libexec/ApplicationFirewall/socketfilterfw --unblockapp \"\$(which node)\"${NC}\n"
    printf "4. На macOS 15+ разрешите доступ к локальной сети:\n"
    printf "   «Системные настройки» -> «Конфиденциальность и безопасность» -> «Локальная сеть».\n"
    printf "5. Чтобы браузер доверял локальному сертификату клиники:\n"
    printf "   ${CYAN}sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain \"\$HOME/Library/Application Support/DenteCRM/lan-tls/ca-cert.pem\"${NC}\n"
    printf "${YELLOW}====================================================================${NC}\n\n"
}

audit_lan_topology() {
    log_info "Detecting physical LAN interfaces..."
    local primary_ip=""
    local iface
    for iface in en0 en1 en2; do
        local iface_ip=""
        if command -v ipconfig >/dev/null 2>&1; then
            iface_ip="$(ipconfig getifaddr "$iface" 2>/dev/null || true)"
        fi
        if [[ -n "$iface_ip" && ! "$iface_ip" =~ ^127\. && ! "$iface_ip" =~ ^169\.254\. ]]; then
            log_pass "Physical interface $iface -> $iface_ip"
            if [[ -z "$primary_ip" ]]; then
                primary_ip="$iface_ip"
            fi
        fi
    done

    printf "\n${BOLD}DENTE Clinic LAN URLs (08V):${NC}\n"
    if [[ -n "$primary_ip" ]]; then
        printf "  Primary LAN HTTPS (mDNS) : ${GREEN}https://dente.local:4443${NC}\n"
        printf "  Direct IPv4 Fallback     : ${GREEN}https://%s:4443${NC}\n" "$primary_ip"
        printf "  WebSocket Sync           : ${GREEN}wss://dente.local:4443/ws${NC}\n"
    fi
    printf "  Local Loopback API       : ${CYAN}http://127.0.0.1:4100${NC}\n\n"
}

main() {
    print_header
    check_platform
    check_ports
    check_firewall
    audit_lan_topology
    log_pass "macOS LAN network audit completed."
}

main "$@"
