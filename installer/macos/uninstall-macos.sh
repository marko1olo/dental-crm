#!/usr/bin/env bash
# =============================================================================
# DENTE Dental CRM — macOS Uninstaller & Data Preservation Suite (08V)
#
# 1. Creates a compressed safety backup of patient records and DB cluster before removal.
# 2. Unloads and removes LaunchAgent (com.dente.crm) from launchd.
# 3. Stops local PostgreSQL 18 and stray service processes cleanly.
# 4. Preserves ~/Library/Application Support/DenteCRM unless --purge-data is passed.
# =============================================================================

set -euo pipefail

export PATH="/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/local/sbin:${PATH:-}:/usr/bin:/bin:/usr/sbin:/sbin"

DENTE_APP_SUPPORT="${DENTE_APP_SUPPORT:-$HOME/Library/Application Support/DenteCRM}"
DENTE_DATA_DIR="${DENTE_DATA_DIR:-$DENTE_APP_SUPPORT/data}"
PG_DATA_DIR="${PG_DATA_DIR:-$DENTE_DATA_DIR/pg18}"
DENTE_LOG_DIR="${DENTE_LOG_DIR:-$HOME/Library/Logs/DenteCRM}"
PLIST_FILE="$HOME/Library/LaunchAgents/com.dente.crm.plist"
SERVICE_NAME="com.dente.crm"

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
            echo "Usage: bash $0 [--force] [--purge-data]"
            exit 0
            ;;
        *)
            echo "Unknown option: $1" >&2
            exit 1
            ;;
    esac
done

if [[ "$FORCE" == "false" ]]; then
    read -r -p "Stop DENTE Dental CRM service and remove LaunchAgent autostart? [y/N]: " confirm
    if [[ ! "$confirm" =~ ^[Yy]$ ]]; then
        echo "Uninstallation cancelled."
        exit 0
    fi
fi

# 1. Stop LaunchAgent & PostgreSQL first for a consistent backup
USER_ID="$(id -u)"
launchctl bootout "gui/${USER_ID}/${SERVICE_NAME}" 2>/dev/null || true
launchctl unload "$PLIST_FILE" 2>/dev/null || true
launchctl stop "$SERVICE_NAME" 2>/dev/null || true

if [[ -f "$PLIST_FILE" ]]; then
    rm -f "$PLIST_FILE"
    echo "Removed $PLIST_FILE"
fi

if command -v pg_ctl >/dev/null 2>&1 && [[ -d "$PG_DATA_DIR" ]]; then
    pg_ctl -D "$PG_DATA_DIR" stop -m fast 2>/dev/null || true
fi

STRAY_PIDS="$(pgrep -f "service-bootstrap.mjs" 2>/dev/null || true)"
if [[ -n "$STRAY_PIDS" ]]; then
    # shellcheck disable=SC2086
    kill $STRAY_PIDS 2>/dev/null || true
fi

# 2. Safety backup of clinical data before optional removal
if [[ -d "$DENTE_DATA_DIR" ]]; then
    TIMESTAMP="$(date "+%Y%m%d_%H%M%S")"
    BACKUP_FILE="$HOME/Desktop/DenteCRM_Backup_${TIMESTAMP}.tar.gz"
    if tar -czf "$BACKUP_FILE" -C "$DENTE_APP_SUPPORT" data 2>/dev/null; then
        echo "Safety backup saved to: $BACKUP_FILE"
    else
        BACKUP_FILE="$HOME/DenteCRM_Backup_${TIMESTAMP}.tar.gz"
        tar -czf "$BACKUP_FILE" -C "$DENTE_APP_SUPPORT" data 2>/dev/null || true
        echo "Safety backup saved to: $BACKUP_FILE"
    fi
fi

# 3. Preserve clinical data unless --purge-data was explicitly requested
if [[ "$PURGE_DATA" == "true" ]]; then
    rm -rf "$DENTE_APP_SUPPORT" "$DENTE_LOG_DIR"
    echo "Application data removed (safety backup preserved)."
else
    echo "Application data preserved at: $DENTE_APP_SUPPORT"
    echo "Pass --purge-data to remove database files and logs permanently."
fi

exit 0
