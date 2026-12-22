#!/usr/bin/env bash
# ==============================================================================
# DENTE DENTAL CRM — AUTOMATED VPS BACKUP TO S3
# ==============================================================================
# Creates an archive of:
#   1. Redis RDB snapshot (dente:booking_queue & cached sessions)
#   2. Local JSON queue directory
#   3. Caddy TLS certificates and configurations
# Uploads to S3 bucket (Selectel, MinIO, Yandex Cloud, AWS) if configured.
# ==============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

ENV_FILE=".env"
if [ ! -f "$ENV_FILE" ]; then
    echo "ERROR: .env not found!"
    exit 1
fi

set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a

TIMESTAMP=$(date +"%Y%m%d_%H%M%S")
BACKUP_DIR="/tmp/dente_backup_${TIMESTAMP}"
BACKUP_ARCHIVE="${SCRIPT_DIR}/logs/dente_vps_backup_${TIMESTAMP}.tar.gz"

mkdir -p "$BACKUP_DIR"
mkdir -p "${SCRIPT_DIR}/logs"

echo "[Backup] Starting backup at $(date)..."

# 1. Trigger Redis BGSAVE and wait
BACKUP_ERRORS=0
if docker compose -f docker-compose.prod.yml ps redis | grep -q "Up"; then
    echo "[Backup] Triggering Redis BGSAVE..."
    if ! docker compose -f docker-compose.prod.yml exec -T -e REDISCLI_AUTH="${REDIS_PASSWORD}" redis redis-cli BGSAVE; then
        echo "[Backup] ERROR: Redis BGSAVE failed!" >&2
        BACKUP_ERRORS=$((BACKUP_ERRORS + 1))
    else
        sleep 3
        if ! docker compose -f docker-compose.prod.yml cp redis:/data/dump.rdb "${BACKUP_DIR}/dump.rdb"; then
            echo "[Backup] ERROR: Failed to copy Redis dump.rdb!" >&2
            BACKUP_ERRORS=$((BACKUP_ERRORS + 1))
        fi
    fi
fi

# 2. Copy pending JSON queue files
if [ -d "services/booking-server/data" ]; then
    cp -r services/booking-server/data "${BACKUP_DIR}/queue_data"
fi

# 3. Copy Caddy data (certificates)
if docker volume inspect deploy_caddy_data &>/dev/null; then
    if ! docker run --rm -v deploy_caddy_data:/data -v "${BACKUP_DIR}:/backup" alpine tar czf /backup/caddy_certs.tar.gz -C /data .; then
        echo "[Backup] ERROR: Failed to archive Caddy TLS data!" >&2
        BACKUP_ERRORS=$((BACKUP_ERRORS + 1))
    fi
fi

if [ "$BACKUP_ERRORS" -gt 0 ]; then
    echo "[Backup] FATAL: ${BACKUP_ERRORS} critical backup step(s) failed; aborting archive." >&2
    rm -rf "$BACKUP_DIR"
    exit 1
fi

# 4. Pack into single compressed archive
tar -czf "$BACKUP_ARCHIVE" -C "$BACKUP_DIR" .
rm -rf "$BACKUP_DIR"

echo "[Backup] Archive created: $BACKUP_ARCHIVE ($(du -h "$BACKUP_ARCHIVE" | cut -f1))"

# 5. Upload to S3 if credentials are set
if [ -n "${S3_ENDPOINT:-}" ] && [ -n "${S3_BUCKET:-}" ] && [ -n "${S3_ACCESS_KEY:-}" ] && [ -n "${S3_SECRET_KEY:-}" ]; then
    echo "[Backup] Uploading to S3 bucket ${S3_BUCKET} (${S3_ENDPOINT})..."
    
    # Check if aws-cli or s3cmd or python is available
    if command -v aws &>/dev/null; then
        AWS_ACCESS_KEY_ID="$S3_ACCESS_KEY" \
        AWS_SECRET_ACCESS_KEY="$S3_SECRET_KEY" \
        aws --endpoint-url="$S3_ENDPOINT" s3 cp "$BACKUP_ARCHIVE" "s3://${S3_BUCKET}/$(basename "$BACKUP_ARCHIVE")"
        echo "[Backup] Successfully uploaded to S3 via aws-cli."
    else
        echo "[Backup] aws-cli not installed. Saved locally in ${BACKUP_ARCHIVE}."
    fi
else
    echo "[Backup] S3 not configured in .env. Backup saved locally in ${BACKUP_ARCHIVE}."
fi

# 6. Retention policy: Keep only last 14 days locally
find "${SCRIPT_DIR}/logs" -name "dente_vps_backup_*.tar.gz" -mtime +14 -delete 2>/dev/null || true

echo "[Backup] Finished successfully at $(date)."
