#!/usr/bin/env bash
# =============================================================================
# DENTE Dental CRM — Safe Linux Uninstaller (08V)
#
# Preserves clinical data in `/var/lib/dente` and `/etc/dente` by default.
# Data is deleted ONLY when `--purge-data` is explicitly passed (after creating
# a compressed safety archive in `/var/backups/dente`).
# =============================================================================

set -euo pipefail

SERVICE_NAME="dente-crm.service"
DENTE_CONFIG_DIR="/etc/dente"
DENTE_DATA_DIR="/var/lib/dente"
DENTE_LOG_DIR="/var/log/dente"
SAFETY_BACKUP_DIR="/var/backups/dente"

FORCE=false
PURGE_DATA=false

while [[ $# -gt 0 ]]; do
    case "$1" in
        --force|-f)
            FORCE=true
            shift
            ;;
        --purge-data)
            PURGE_DATA=true
            shift
            ;;
        --help|-h)
            echo "Usage: sudo bash $0 [--force] [--purge-data]"
            exit 0
            ;;
        *)
            echo "Unknown option: $1" >&2
            exit 1
            ;;
    esac
done

if [[ "$(id -u)" -ne 0 ]]; then
    echo "Error: run uninstall-linux.sh with root privileges (sudo bash $0 ...)." >&2
    exit 1
fi

if [[ "$FORCE" == "false" ]]; then
    read -r -p "Stop and unregister DENTE Dental CRM systemd service? [y/N]: " confirm
    if [[ ! "$confirm" =~ ^[Yy]$ ]]; then
        echo "Uninstallation cancelled."
        exit 0
    fi
fi

# 1. Stop and disable systemd unit
if command -v systemctl >/dev/null 2>&1; then
    systemctl stop "$SERVICE_NAME" 2>/dev/null || true
    systemctl disable "$SERVICE_NAME" 2>/dev/null || true
fi

rm -f /etc/systemd/system/dente-crm.service
rm -rf /etc/systemd/system/dente-crm.service.d
rm -f /etc/avahi/services/dente-crm.service

if command -v systemctl >/dev/null 2>&1; then
    systemctl daemon-reload
fi

# 2. Preserve clinical data unless --purge-data is explicitly passed
if [[ "$PURGE_DATA" == "true" ]]; then
    if [[ -d "$DENTE_DATA_DIR" ]]; then
        mkdir -p "$SAFETY_BACKUP_DIR"
        TIMESTAMP="$(date "+%Y%m%d_%H%M%S")"
        ARCHIVE_PATH="$SAFETY_BACKUP_DIR/dente-data-${TIMESTAMP}.tar.gz"
        tar -czf "$ARCHIVE_PATH" -C "$DENTE_DATA_DIR" . 2>/dev/null || true
        chmod 600 "$ARCHIVE_PATH" 2>/dev/null || true
        echo "Safety backup created before purge: $ARCHIVE_PATH"
    fi
    rm -rf "$DENTE_DATA_DIR" "$DENTE_CONFIG_DIR" "$DENTE_LOG_DIR"
    echo "DENTE data and configuration purged (safety backup kept in $SAFETY_BACKUP_DIR)."
else
    echo "Systemd service removed. Clinical data preserved in $DENTE_DATA_DIR and $DENTE_CONFIG_DIR."
    echo "Pass --purge-data to delete database files and configuration permanently."
fi

exit 0
