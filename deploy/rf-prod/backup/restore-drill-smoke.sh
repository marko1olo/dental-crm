#!/usr/bin/env sh
# ==============================================================================
# DENTE CRM — WEEKLY AUTOMATED PG18 WAL-G RESTORE DRILL SMOKE TEST
# ==============================================================================
# Proves 3-2-1 backup recoverability on an isolated ephemeral PG18 instance:
#   1. Fetches LATEST encrypted base backup + WAL via wal-g into isolated temp dir.
#   2. Boots isolated PG18 on loopback ephemeral port (55432).
#   3. Verifies data_checksums=on, recovery completion, and SELECT count(*) FROM patients.
#   4. Measures real RTO in seconds and sends ZERO-PHI pass/fail report to Telegram.
#   5. Always destroys temp PGDATA via EXIT trap.
# ==============================================================================

set -eu

DRILL_PORT="${DRILL_PG_PORT:-55432}"
DRILL_DB="${PG_TENANT_DB:-dente_tenant_med}"
DRILL_USER="${PG_TENANT_USER:-dente_med_app}"
DRILL_WORK_DIR=$(mktemp -d "${TMPDIR:-/tmp}/dente-pg18-restore-drill.XXXXXX")
PG_BIN_DIR="${PG_BIN_DIR:-/usr/lib/postgresql/18/bin}"
START_EPOCH=$(date -u +%s)

cleanup() {
	if [ -x "${PG_BIN_DIR}/pg_ctl" ] && [ -f "${DRILL_WORK_DIR}/pgdata/postmaster.pid" ]; then
		"${PG_BIN_DIR}/pg_ctl" -D "${DRILL_WORK_DIR}/pgdata" -m immediate stop >/dev/null 2>&1 || true
	fi
	rm -rf "${DRILL_WORK_DIR}"
}
trap cleanup EXIT INT TERM

notify_telegram() {
	status="$1"
	message="$2"
	if [ -z "${TELEGRAM_ALERT_BOT_TOKEN:-}" ] || [ -z "${TELEGRAM_ALERT_CHAT_ID:-}" ]; then
		return 0
	fi
	payload=$(printf '{"chat_id":"%s","text":"[DENTE RF-PROD RESTORE DRILL] %s: %s"}' \
		"${TELEGRAM_ALERT_CHAT_ID}" "${status}" "${message}")
	if command -v curl >/dev/null 2>&1; then
		printf 'url = "https://api.telegram.org/bot%s/sendMessage"\n' "${TELEGRAM_ALERT_BOT_TOKEN}" | \
			curl -fsS --max-time 10 -K - \
				-H "Content-Type: application/json" \
				--data-raw "${payload}" >/dev/null 2>&1 || true
		return 0
	fi
	wget -qO- --header="Content-Type: application/json" \
		--post-data="${payload}" \
		"https://api.telegram.org/bot${TELEGRAM_ALERT_BOT_TOKEN}/sendMessage" >/dev/null 2>&1 || true
}

if [ -z "${WALG_S3_PREFIX:-}" ]; then
	echo "FATAL: WALG_S3_PREFIX is required for restore drill" >&2
	exit 1
fi

if [ -z "${WALG_LIBSODIUM_KEY:-}" ] && [ -z "${WALG_LIBSODIUM_KEY_PATH:-}" ] && [ -z "${WALG_PGP_KEY_PATH:-}" ]; then
	echo "FATAL: Client-side encryption key (WALG_LIBSODIUM_KEY / WALG_PGP_KEY_PATH) is mandatory for restore drill" >&2
	exit 1
fi

PGDATA_DRILL="${DRILL_WORK_DIR}/pgdata"
case "${PGDATA_DRILL}" in
	"${DRILL_WORK_DIR}/pgdata") ;;
	*)
		echo "FATAL: Refusing unsafe PGDATA_DRILL target: ${PGDATA_DRILL}" >&2
		exit 1
		;;
esac
mkdir -p "${PGDATA_DRILL}"
chmod 700 "${PGDATA_DRILL}"

echo "[restore-drill] Fetching LATEST encrypted backup from ${WALG_S3_PREFIX}..."
if ! wal-g backup-fetch "${PGDATA_DRILL}" LATEST; then
	notify_telegram "CRITICAL" "Weekly WAL-G backup-fetch FAILED"
	exit 1
fi

# Configure isolated recovery without touching production archive or external ports
cat <<EOF >> "${PGDATA_DRILL}/postgresql.auto.conf"
listen_addresses = '127.0.0.1'
port = ${DRILL_PORT}
archive_mode = off
restore_command = 'wal-g wal-fetch %f %p'
recovery_target = 'immediate'
recovery_target_action = 'promote'
EOF

touch "${PGDATA_DRILL}/recovery.signal"

echo "[restore-drill] Booting isolated PG18 on 127.0.0.1:${DRILL_PORT}..."
if ! "${PG_BIN_DIR}/pg_ctl" -D "${PGDATA_DRILL}" -l "${DRILL_WORK_DIR}/pg.log" -w -t 120 start; then
	notify_telegram "CRITICAL" "Weekly PG18 Restore Drill failed to start ephemeral cluster"
	exit 1
fi

export PGCONNECT_TIMEOUT="${PGCONNECT_TIMEOUT:-10}"
CHECKSUMS=$("${PG_BIN_DIR}/psql" -w -h 127.0.0.1 -p "${DRILL_PORT}" -U "${DRILL_USER}" -d "${DRILL_DB}" -tAc "SHOW data_checksums;")
TABLE_COUNT=$("${PG_BIN_DIR}/psql" -w -h 127.0.0.1 -p "${DRILL_PORT}" -U "${DRILL_USER}" -d "${DRILL_DB}" -tAc "SELECT count(*) FROM pg_tables WHERE schemaname = 'public';")
PATIENT_COUNT=$("${PG_BIN_DIR}/psql" -w -h 127.0.0.1 -p "${DRILL_PORT}" -U "${DRILL_USER}" -d "${DRILL_DB}" -tAc "SELECT count(*) FROM patients;")

END_EPOCH=$(date -u +%s)
RTO_SECONDS=$((END_EPOCH - START_EPOCH))

if [ "${CHECKSUMS}" != "on" ]; then
	notify_telegram "CRITICAL" "PG18 Restore Drill FAILED: data_checksums=${CHECKSUMS} (expected on)"
	exit 1
fi

if ! [ "${TABLE_COUNT}" -gt 0 ] 2>/dev/null; then
	notify_telegram "CRITICAL" "PG18 Restore Drill FAILED: restored database contains 0 public tables"
	exit 1
fi

echo "[restore-drill] PASS: data_checksums=on, tables=${TABLE_COUNT}, patients_count=${PATIENT_COUNT}, RTO=${RTO_SECONDS}s"
notify_telegram "PASS" "PG18 Restore Drill OK (data_checksums=on, tables=${TABLE_COUNT}, patients_count=${PATIENT_COUNT}, RTO=${RTO_SECONDS}s)"
