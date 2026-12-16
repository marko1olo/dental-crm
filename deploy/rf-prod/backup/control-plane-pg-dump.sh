#!/usr/bin/env sh
# ==============================================================================
# DENTE RF-PROD — CONTROL-PLANE POSTGRESQL 18 BACKUP (NODE 2 DR, S77/D9)
# ==============================================================================
# Node 2 (docker-compose.control-plane.yml) stores the ZERO-PHI control-plane
# DB (clinic licenses, tariffs, branch_leases, ModelManifestV2, AI token
# counters). S77/D9: that DB had NO backup story at all — losing the VM meant
# losing the license/tariff registry. Node 1 is protected by the wal-g 3-2-1
# chain; this script gives Node 2 the same minimum:
#
#   1. Nightly logical dump (pg_dump, gzip, AES-256 symmetrical encryption).
#   2. Local retention: keep the last LOCAL_RETAIN_DAYS daily dumps.
#   3. OFF-NODE copy hook: 3-2-1 requires a copy OUTSIDE Node 2. Set
#      DR_REMOTE_TARGET to an rsync/scp/S3 target (rsync fragment, e.g.
#      "user@backup-host:/srv/dente-cp-backups") and the script pushes every
#      fresh dump there. If DR_REMOTE_TARGET is empty the script still exits 0
#      but prints a WARNING on every run — an off-node-less
#      backup must stay visible, not silent.
#
# Scheduling (host cron on Node 2 — the control-plane compose has no sidecar):
#   # /etc/cron.d/dente-control-plane-backup
#   15 3 * * * root /opt/dente/deploy/rf-prod/backup/control-plane-pg-dump.sh >>/var/log/dente-cp-backup.log 2>&1
#
# RESTORE (documented drill — run on a scratch machine quarterly):
#   gunzip < dente_control_plane_YYYYMMDD.sql.gz | \
#     openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 -pass file:/etc/dente_cp_backup.key
#   docker compose -f docker-compose.control-plane.yml exec -T pg18-control-plane \
#     psql -U "$PG_CONTROL_PLANE_USER" -d "$PG_CONTROL_PLANE_DB" < dump.sql
#
# POSIX sh; runs ON THE NODE 2 HOST (needs docker compose CLI), reads DB creds
# from the .env file next to docker-compose.control-plane.yml.
# ==============================================================================

set -eu

# Resolve the directory holding docker-compose.control-plane.yml
SCRIPT_DIR=$(cd "$(dirname "$0")" && pwd)
ENV_FILE="${ENV_FILE:-$SCRIPT_DIR/../.env.prod}"
BACKUP_DIR="${CP_BACKUP_DIR:-/var/backups/dente-control-plane}"
LOCAL_RETAIN_DAYS="${CP_LOCAL_RETAIN_DAYS:-14}"
REMOTE_TARGET="${DR_REMOTE_TARGET:-}"
KEY_FILE="${CP_BACKUP_KEY_FILE:-/etc/dente_cp_backup.key}"
STAMP=$(date -u +"%Y%m%dT%H%M%SZ")

log() { echo "[cp-pg-dump $(date -u +'%Y-%m-%dT%H:%M:%SZ')] $*"; }
warn() { log "WARNING: $*"; }
fatal() { log "FATAL: $*"; exit 1; }

[ -f "${ENV_FILE}" ] || fatal "env file not found: ${ENV_FILE} (set ENV_FILE=...)"
# Load only the two DB vars we need (no eval of the whole file).
PG_USER=$(sed -n 's/^PG_CONTROL_PLANE_USER=//p' "${ENV_FILE}" | head -1 | tr -d '"' | tr -d "'")
PG_DB=$(sed -n 's/^PG_CONTROL_PLANE_DB=//p' "${ENV_FILE}" | head -1 | tr -d '"' | tr -d "'")
[ -n "${PG_USER}" ] || PG_USER=dente_cp_app
[ -n "${PG_DB}" ] || PG_DB=dente_control_plane

command -v docker >/dev/null 2>&1 || fatal "docker CLI not found on host"
[ -r "${KEY_FILE}" ] || fatal "encryption key file ${KEY_FILE} missing/unreadable (openssl rand -base64 48 > ${KEY_FILE}; chmod 600)"

mkdir -p "${BACKUP_DIR}"
DUMP_GZ="${BACKUP_DIR}/dente_control_plane_${STAMP}.sql.gz"
DUMP_ENC="${DUMP_GZ}.enc"

log "Dumping ${PG_DB} from pg18-control-plane..."
# Dump inside the container (pg_dump version matches the server), stream to
# the host, compress, encrypt — no plaintext ever hits the disk.
docker compose -f "${SCRIPT_DIR}/../docker-compose.control-plane.yml" exec -T pg18-control-plane \
	pg_dump -U "${PG_USER}" -d "${PG_DB}" \
	| gzip -9 \
	| openssl enc -aes-256-cbc -salt -pbkdf2 -iter 100000 -pass file:"${KEY_FILE}" -out "${DUMP_ENC}"

[ -s "${DUMP_ENC}" ] || fatal "encrypted dump is empty — aborting"
log "Created ${DUMP_ENC} ($(du -h "${DUMP_ENC}" | cut -f1))"

# Retention: daily local copies
find "${BACKUP_DIR}" -name "dente_control_plane_*.sql.gz.enc" -mtime "+${LOCAL_RETAIN_DAYS}" -delete
log "Local retention applied (keep ${LOCAL_RETAIN_DAYS} days)."

# 3-2-1: off-node copy
if [ -n "${REMOTE_TARGET}" ]; then
	if rsync -a --delete-before "${BACKUP_DIR}/dente_control_plane_${STAMP}.sql.gz.enc" "${REMOTE_TARGET}/"; then
		log "Off-node copy pushed to ${REMOTE_TARGET}"
	else
		fatal "Off-node copy to ${REMOTE_TARGET} FAILED — backup is single-node only"
	fi
else
	warn "DR_REMOTE_TARGET is empty — dump exists ONLY on Node 2 (no 3-2-1 off-node copy). Configure rsync/S3 target."
fi

log "Control-plane backup completed."
