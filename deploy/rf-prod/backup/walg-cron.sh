#!/usr/bin/env sh
# ==============================================================================
# DENTE CRM — WAL-G 3-2-1 CONTINUOUS ARCHIVING, NIGHTLY ENCRYPTED BACKUP &
# WEEKLY RESTORE DRILL CRON
# ==============================================================================
# Runs inside the wal-g sidecar (daemon-tick every 60s) on Node 1 (152-FZ PHI
# contour). Client-side encryption (Libsodium, WALG_LIBSODIUM_KEY_TRANSFORM=hex
# — S77/D1) happens BEFORE upload to RU S3. ZERO PHI is ever written to logs
# or Telegram alerts!
#
# S77/D2: the weekly restore drill is NOT a paper promise anymore — the
# --daemon-tick loop schedules restore-drill-smoke.sh every
# WALG_RESTORE_DRILL_INTERVAL_DAYS (default 7) and stamps pass/fail into the
# heartbeat. S77/D3: Prometheus textfile metrics (dente_walg_*) are written to
# WALG_METRICS_DIR and served by the node-exporter textfile collector — see
# monitoring/alerts.yml.
# ==============================================================================

set -eu

HEARTBEAT_FILE="${WALG_HEARTBEAT_FILE:-/tmp/walg-heartbeat.json}"
LAST_FULL_MARKER="${WALG_LAST_FULL_MARKER:-/tmp/walg-last-full-day}"
RETAIN_FULL_COUNT="${WALG_RETAIN_FULL_COUNT:-14}"
NIGHTLY_HOUR_MSK="${WALG_NIGHTLY_HOUR_MSK:-03}"
PGDATA_DIR="${PGDATA:-/var/lib/postgresql/data}"
# S77/D2+D3: persistent state dir (docker volume walg_metrics). Markers and
# Prometheus textfile metrics live here so they survive container restarts.
METRICS_DIR="${WALG_METRICS_DIR:-/var/lib/dente-metrics}"
METRICS_FILE="${METRICS_DIR}/dente-walg.prom"
RESTORE_DRILL_SCRIPT="${WALG_RESTORE_DRILL_SCRIPT:-/opt/dente-backup/restore-drill-smoke.sh}"
RESTORE_DRILL_INTERVAL_DAYS="${WALG_RESTORE_DRILL_INTERVAL_DAYS:-7}"
LAST_FULL_EPOCH_MARKER="${METRICS_DIR}/last-full-backup.epoch"
LAST_DRILL_EPOCH_MARKER="${METRICS_DIR}/last-restore-drill.epoch"
LAST_DRILL_ATTEMPT_MARKER="${METRICS_DIR}/last-restore-drill-attempt.epoch"

notify_telegram() {
	status="$1"
	summary="$2"
	if [ -z "${TELEGRAM_ALERT_BOT_TOKEN:-}" ] || [ -z "${TELEGRAM_ALERT_CHAT_ID:-}" ]; then
		return 0
	fi
	payload=$(printf '{"chat_id":"%s","text":"[DENTE RF-PROD WAL-G] %s: %s"}' \
		"${TELEGRAM_ALERT_CHAT_ID}" "${status}" "${summary}")
	wget -qO- --header="Content-Type: application/json" \
		--post-data="${payload}" \
		"https://api.telegram.org/bot${TELEGRAM_ALERT_BOT_TOKEN}/sendMessage" >/dev/null 2>&1 || true
}

write_heartbeat() {
	mode="$1"
	status="$2"
	now_iso=$(date -u +"%Y-%m-%dT%H:%M:%SZ")
	now_epoch=$(date -u +%s)
	tmp_file="${HEARTBEAT_FILE}.tmp.$$"
	printf '{"mode":"%s","status":"%s","timestampIso":"%s","timestampEpoch":%s}\n' \
		"${mode}" "${status}" "${now_iso}" "${now_epoch}" > "${tmp_file}"
	mv "${tmp_file}" "${HEARTBEAT_FILE}"
}

# S77/D3: Prometheus textfile metrics (served by node-exporter's textfile
# collector; see monitoring/alerts.yml DenteWalg* alerts). 0 = never / not yet.
write_metrics() {
	last_full_epoch=0
	[ -f "${LAST_FULL_EPOCH_MARKER}" ] && last_full_epoch=$(cat "${LAST_FULL_EPOCH_MARKER}" 2>/dev/null || echo 0)
	last_drill_epoch=0
	[ -f "${LAST_DRILL_EPOCH_MARKER}" ] && last_drill_epoch=$(cat "${LAST_DRILL_EPOCH_MARKER}" 2>/dev/null || echo 0)
	mkdir -p "${METRICS_DIR}"
	tmp_prom="${METRICS_FILE}.tmp.$$"
	{
		echo '# HELP dente_walg_last_full_backup_timestamp_seconds Epoch of the last successful WAL-G full backup-push.'
		echo '# TYPE dente_walg_last_full_backup_timestamp_seconds gauge'
		echo "dente_walg_last_full_backup_timestamp_seconds ${last_full_epoch:-0}"
		echo '# HELP dente_walg_last_restore_drill_timestamp_seconds Epoch of the last PASSED PG18 restore drill.'
		echo '# TYPE dente_walg_last_restore_drill_timestamp_seconds gauge'
		echo "dente_walg_last_restore_drill_timestamp_seconds ${last_drill_epoch:-0}"
	} > "${tmp_prom}"
	mv "${tmp_prom}" "${METRICS_FILE}"
}

validate_prereqs() {
	if [ -z "${WALG_S3_PREFIX:-}" ]; then
		echo "FATAL: WALG_S3_PREFIX is required" >&2
		exit 1
	fi
	if [ -z "${WALG_LIBSODIUM_KEY:-}" ] && [ -z "${WALG_LIBSODIUM_KEY_PATH:-}" ] && [ -z "${WALG_PGP_KEY_PATH:-}" ]; then
		echo "FATAL: Client-side encryption key (WALG_LIBSODIUM_KEY / WALG_PGP_KEY_PATH) is mandatory for 152-FZ" >&2
		exit 1
	fi
	# S77/D1 fail-closed: the compose canon is a HEX key (openssl rand -hex 32)
	# decoded by wal-g via WALG_LIBSODIUM_KEY_TRANSFORM=hex. Without the
	# transform wal-g treats the value as RAW key material (truncated/
	# zero-padded to 32 bytes) — encryption "works" but the key is not the one
	# the operator generated, so decrypt/restore is broken. Refuse to run
	# unless an explicit hex/base64 transform is set; compose pins hex.
	if [ -n "${WALG_LIBSODIUM_KEY:-}" ]; then
		case "${WALG_LIBSODIUM_KEY_TRANSFORM:-}" in
			hex | base64) ;;
			*)
				echo "FATAL: WALG_LIBSODIUM_KEY is set but WALG_LIBSODIUM_KEY_TRANSFORM='${WALG_LIBSODIUM_KEY_TRANSFORM:-}' is not hex/base64 — wal-g would misread the key material. Canon: 64-char hex key + WALG_LIBSODIUM_KEY_TRANSFORM=hex (docker-compose.prod.yml, preflight-env-check.mjs)" >&2
				exit 1
			;;
		esac
	fi
}

run_full_backup() {
	echo "[walg-cron] Starting encrypted full backup-push to ${WALG_S3_PREFIX}..."
	if ! wal-g backup-push "${PGDATA_DIR}"; then
		write_heartbeat "full_backup" "failed"
		notify_telegram "CRITICAL" "Nightly PG18 encrypted backup-push FAILED (check wal-g logs)"
		exit 1
	fi

	echo "[walg-cron] Applying retention policy: retain FULL ${RETAIN_FULL_COUNT}..."
	if ! wal-g delete retain FULL "${RETAIN_FULL_COUNT}" --confirm; then
		write_heartbeat "retention_prune" "warn"
		notify_telegram "WARNING" "PG18 backup succeeded but retention pruning failed"
	fi

	date -u +"%Y-%m-%d" > "${LAST_FULL_MARKER}"
	date -u +%s > "${LAST_FULL_EPOCH_MARKER}"
	write_heartbeat "full_backup" "ok"
	write_metrics
	echo "[walg-cron] Encrypted full backup completed cleanly."
}

run_daemon_tick() {
	current_hour=$(date +"%H")
	today=$(date -u +"%Y-%m-%d")
	last_day=""
	if [ -f "${LAST_FULL_MARKER}" ]; then
		last_day=$(cat "${LAST_FULL_MARKER}" 2>/dev/null || true)
	fi

	if [ "${current_hour}" = "${NIGHTLY_HOUR_MSK}" ] && [ "${last_day}" != "${today}" ]; then
		run_full_backup
		return
	fi

	run_restore_drill_if_due
	run_archiver_watchdog
}

# S77/D2: the weekly restore drill was paper-only — nothing ever invoked
# restore-drill-smoke.sh. The daemon-tick now runs it every
# RESTORE_DRILL_INTERVAL_DAYS (default 7). A failed drill stamps the heartbeat
# with "failed" (the sidecar healthcheck goes unhealthy — honest signal) and
# page Telegram; a pass updates the dente_walg_last_restore_drill_* metric.
run_restore_drill_if_due() {
	now_epoch=$(date -u +%s)
	last_attempt_epoch=0
	if [ -f "${LAST_DRILL_ATTEMPT_MARKER}" ]; then
		last_attempt_epoch=$(cat "${LAST_DRILL_ATTEMPT_MARKER}" 2>/dev/null || echo 0)
	fi
	interval_seconds=$((RESTORE_DRILL_INTERVAL_DAYS * 86400))
	if [ $((now_epoch - last_attempt_epoch)) -lt "${interval_seconds}" ]; then
		return 0
	fi

	if [ ! -x "${RESTORE_DRILL_SCRIPT}" ]; then
		write_heartbeat "restore_drill" "failed"
		notify_telegram "CRITICAL" "Restore drill is due but ${RESTORE_DRILL_SCRIPT} is missing/not executable — 3-2-1 recoverability is UNVERIFIED"
		return 1
	fi

	date -u +%s > "${LAST_DRILL_ATTEMPT_MARKER}"
	echo "[walg-cron] Weekly restore drill is due — running ${RESTORE_DRILL_SCRIPT}..."
	if sh "${RESTORE_DRILL_SCRIPT}"; then
		date -u +%s > "${LAST_DRILL_EPOCH_MARKER}"
		write_heartbeat "restore_drill" "ok"
		write_metrics
		return 0
	fi
	# The drill script already notified Telegram and logged the failure stage.
	write_heartbeat "restore_drill" "failed"
	return 1
}

# S61/D2: heartbeat "ok" is only honest if WAL archiving itself is not
# failing. When a postgres client is available (psql), compare
# pg_stat_archiver.failed_count against the last observed value: growth
# means segments are NOT leaving pg_wal, so report failure instead of
# painting the heartbeat green. Without psql this check degrades to the
# freshness+status gate in the sidecar healthcheck.
run_archiver_watchdog() {
	if ! command -v psql >/dev/null 2>&1; then
		write_heartbeat "wal_archiver_tick" "ok"
		return 0
	fi
	failed_now=$(psql -tAc "SELECT failed_count FROM pg_stat_archiver" 2>/dev/null || echo "")
	if [ -z "${failed_now}" ]; then
		write_heartbeat "wal_archiver_tick" "ok"
		return 0
	fi
	failed_last=""
	[ -f "${HEARTBEAT_FILE%.json}-archiver-failed" ] && \
		failed_last=$(cat "${HEARTBEAT_FILE%.json}-archiver-failed" 2>/dev/null || true)
	if [ -n "${failed_last}" ] && [ "${failed_now}" -gt "${failed_last}" ] 2>/dev/null; then
		write_heartbeat "wal_archiver" "failed"
		notify_telegram "CRITICAL" "WAL archiver failed_count increased (${failed_last} -> ${failed_now}): segments are NOT leaving pg_wal"
		return 1
	fi
	printf '%s' "${failed_now}" > "${HEARTBEAT_FILE%.json}-archiver-failed"
	write_heartbeat "wal_archiver_tick" "ok"
	return 0
}

main() {
	validate_prereqs
	case "${1:---full}" in
		--daemon-tick)
			run_daemon_tick
			;;
		--full)
			run_full_backup
			;;
		*)
			echo "Usage: $0 [--full | --daemon-tick]" >&2
			exit 2
			;;
	esac
}

main "$@"
