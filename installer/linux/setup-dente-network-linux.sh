#!/usr/bin/env bash
# =============================================================================
# DENTE Dental CRM — Linux Clinic LAN Firewall, Avahi mDNS & Root CA Setup (08V)
#
# Idempotent network setup for Ubuntu, Debian, Astra Linux, ALT Linux, and RHEL:
# 1. Detects active firewall (`ufw` OR `firewalld`).
# 2. Opens TCP 4443 (LAN HTTPS/WSS), UDP 4101 (LAN Discovery), UDP 5353 (mDNS)
#    STRICTLY for private LAN subnets (RFC1918: 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16).
# 3. Explicitly denies/blocks external TCP 5432, TCP 5438 (PostgreSQL 18) and TCP 4100 (loopback API).
# 4. Audits/configures `avahi-daemon` for `dente.local` mDNS discovery.
# 5. Imports Local Root CA (`ca-cert.pem`) into system trust store (`update-ca-certificates` /
#    `update-ca-trust`) and Chromium/Firefox NSS DB when requested.
# =============================================================================

set -euo pipefail

DRY_RUN=false
IMPORT_CA_ONLY=false
CA_CERT_PATH="${DENTE_LAN_CA_CERT_PATH:-/etc/dente/lan-tls/ca-cert.pem}"
RFC1918_SUBNETS=("10.0.0.0/8" "172.16.0.0/12" "192.168.0.0/16")

while [[ $# -gt 0 ]]; do
    case "$1" in
        --dry-run)
            DRY_RUN=true
            shift
            ;;
        --import-ca-only)
            IMPORT_CA_ONLY=true
            shift
            ;;
        --ca-cert)
            CA_CERT_PATH="$2"
            shift 2
            ;;
        --help|-h)
            echo "Usage: sudo bash $0 [--dry-run] [--import-ca-only] [--ca-cert <path>]"
            exit 0
            ;;
        *)
            echo "Unknown option: $1" >&2
            exit 1
            ;;
    esac
done

log_info() { printf '[INFO] %s\n' "$1"; }
log_warn() { printf '[WARN] %s\n' "$1"; }
log_pass() { printf '[PASS] %s\n' "$1"; }
log_fail() { printf '[FAIL] %s\n' "$1" >&2; }

run_cmd() {
    if [[ "$DRY_RUN" == "true" ]]; then
        printf '[DRY-RUN] %s\n' "$*"
        return 0
    fi
    "$@"
}

require_root_if_mutating() {
    if [[ "$DRY_RUN" == "false" && "$(id -u)" -ne 0 ]]; then
        log_fail "Root privileges are required to configure firewall, Avahi, or system CA trust (run with sudo or --dry-run)."
        exit 1
    fi
}

configure_ufw() {
    log_info "Configuring ufw firewall rules (RFC1918 LAN-only for 4443/4101/5353; deny 5432/5438/4100)..."
    local subnet
    for subnet in "${RFC1918_SUBNETS[@]}"; do
        run_cmd ufw allow from "$subnet" to any port 4443 proto tcp comment "DENTE LAN HTTPS/WSS"
        run_cmd ufw allow from "$subnet" to any port 4101 proto udp comment "DENTE LAN Discovery"
        run_cmd ufw allow from "$subnet" to any port 5353 proto udp comment "DENTE mDNS Avahi"
    done
    run_cmd ufw deny in to any port 5432 proto tcp comment "DENTE Block External PG18 5432"
    run_cmd ufw deny in to any port 5438 proto tcp comment "DENTE Block External PG18 5438"
    run_cmd ufw deny in to any port 4100 proto tcp comment "DENTE Keep Loopback API Local"
    log_pass "ufw rules applied idempotently."
}

configure_firewalld() {
    log_info "Configuring firewalld rich rules (RFC1918 LAN-only for 4443/4101/5353; reject 5432/5438/4100)..."
    local subnet
    for subnet in "${RFC1918_SUBNETS[@]}"; do
        run_cmd firewall-cmd --permanent --add-rich-rule="rule family='ipv4' source address='${subnet}' port protocol='tcp' port='4443' accept"
        run_cmd firewall-cmd --permanent --add-rich-rule="rule family='ipv4' source address='${subnet}' port protocol='udp' port='4101' accept"
        run_cmd firewall-cmd --permanent --add-rich-rule="rule family='ipv4' source address='${subnet}' port protocol='udp' port='5353' accept"
    done
    run_cmd firewall-cmd --permanent --add-rich-rule="rule family='ipv4' port protocol='tcp' port='5432' reject"
    run_cmd firewall-cmd --permanent --add-rich-rule="rule family='ipv4' port protocol='tcp' port='5438' reject"
    run_cmd firewall-cmd --permanent --add-rich-rule="rule family='ipv4' port protocol='tcp' port='4100' reject"
    run_cmd firewall-cmd --reload
    log_pass "firewalld rules applied idempotently."
}

configure_firewall() {
    if command -v ufw >/dev/null 2>&1; then
        configure_ufw
    elif command -v firewall-cmd >/dev/null 2>&1; then
        configure_firewalld
    else
        log_warn "Neither ufw nor firewalld is installed. Ensure your packet filter allows TCP 4443, UDP 4101, UDP 5353 on LAN only and blocks TCP 5432/5438 externally."
    fi
}

audit_loopback_pg() {
    log_info "Auditing PostgreSQL 18 sockets (5432 / 5438 must stay on 127.0.0.1)..."
    local pg_port
    for pg_port in 5432 5438; do
        if command -v ss >/dev/null 2>&1; then
            local exposed
            exposed="$(ss -tlnH "sport = :${pg_port}" 2>/dev/null | grep -E '(0\.0\.0\.0:|\*:|\[::\]:)' || true)"
            if [[ -n "$exposed" ]]; then
                log_fail "SECURITY WARNING: PostgreSQL TCP ${pg_port} is exposed outside loopback! Set listen_addresses = '127.0.0.1'."
            else
                log_pass "Security OK: TCP ${pg_port} is not exposed externally."
            fi
        fi
    done
}

configure_avahi() {
    log_info "Checking avahi-daemon for mDNS hostname 'dente.local'..."
    if ! command -v avahi-daemon >/dev/null 2>&1; then
        log_warn "avahi-daemon not installed. Install with: sudo apt-get install avahi-daemon libnss-mdns"
        return 0
    fi

    local avahi_service="/etc/avahi/services/dente-crm.service"
    if [[ "$DRY_RUN" == "true" ]]; then
        log_info "[DRY-RUN] Would write $avahi_service advertising _dente._tcp and _https._tcp on TCP 4443"
        return 0
    fi

    mkdir -p /etc/avahi/services
    cat <<'EOF' > "$avahi_service"
<?xml version="1.0" standalone="no"?>
<!DOCTYPE service-group SYSTEM "avahi-service.dtd">
<service-group>
  <name replace-wildcards="yes">DENTE Dental CRM on %h</name>
  <service>
    <type>_dente._tcp</type>
    <port>4443</port>
    <txt-record>protocol=https</txt-record>
    <txt-record>udp_discovery=4101</txt-record>
  </service>
  <service>
    <type>_https._tcp</type>
    <port>4443</port>
    <txt-record>path=/</txt-record>
  </service>
</service-group>
EOF
    if command -v systemctl >/dev/null 2>&1; then
        systemctl enable --now avahi-daemon >/dev/null 2>&1 || true
        systemctl reload-or-restart avahi-daemon >/dev/null 2>&1 || true
    fi
    log_pass "Avahi mDNS configured ($avahi_service, port 4443)."
}

import_local_root_ca() {
    if [[ ! -f "$CA_CERT_PATH" ]]; then
        log_warn "Local Root CA file not found yet at $CA_CERT_PATH (generated on first server_host startup)."
        return 0
    fi

    if command -v update-ca-certificates >/dev/null 2>&1; then
        run_cmd install -m 0644 "$CA_CERT_PATH" /usr/local/share/ca-certificates/dente-local-root-ca.crt
        run_cmd update-ca-certificates
        log_pass "Imported Local Root CA via update-ca-certificates (Debian/Ubuntu/Astra)."
    elif command -v update-ca-trust >/dev/null 2>&1; then
        run_cmd install -m 0644 "$CA_CERT_PATH" /etc/pki/ca-trust/source/anchors/dente-local-root-ca.crt
        run_cmd update-ca-trust extract
        log_pass "Imported Local Root CA via update-ca-trust (RHEL/ALT/Fedora)."
    else
        log_warn "No system CA trust updater found. Import $CA_CERT_PATH manually in browser settings."
    fi

    if command -v certutil >/dev/null 2>&1 && [[ -n "${SUDO_USER:-}" ]]; then
        local user_home
        user_home="$(getent passwd "$SUDO_USER" 2>/dev/null | cut -d: -f6 || true)"
        if [[ -n "$user_home" && -d "$user_home/.pki/nssdb" ]]; then
            run_cmd certutil -d "sql:${user_home}/.pki/nssdb" -A -t "C,," -n "DENTE Clinic Local Root CA" -i "$CA_CERT_PATH"
            log_pass "Imported Local Root CA into Chromium/NSS database ($user_home/.pki/nssdb)."
        fi
    fi
}

main() {
    require_root_if_mutating
    if [[ "$IMPORT_CA_ONLY" == "true" ]]; then
        import_local_root_ca
        exit 0
    fi
    configure_firewall
    audit_loopback_pg
    configure_avahi
    import_local_root_ca
    log_pass "Linux clinic LAN network setup completed (HTTPS :4443, UDP :4101, mDNS :5353)."
}

main "$@"
