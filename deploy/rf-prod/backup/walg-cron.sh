#!/usr/bin/env sh
# ==============================================================================
# DENTE CRM — WAL-G 3-2-1 CONTINUOUS ARCHIVING & NIGHTLY ENCRYPTED BACKUP CRON
# ==============================================================================
# Runs inside the wal-g sidecar or host systemd timer on Node 1 (152-FZ PHI contour).
# Client-side encryption (AES-256 / Libsodium) happens BEFORE upload to RU S3.
# ZERO PHI is ever written to logs or Telegram alerts!
# ==============================================================================

set -eu

HEARTBEAT_FILE="${WALG_HEARTBEAT_FILE:-/tmp/walg-heartbeat.json}"
LAST_FULL_MARKER="${WALG_LAST_FULL_MARKER:-/tmp/walg-last-full-day}"
RETAIN_FULL_COUNT="${WALG_RETAIN_FULL_COUNT:-14}"
NIGHTLY_HOUR_MSK="${WALG_NIGHTLY_HOUR_MSK:-03}"
PGDATA_DIR="${PGDATA:-/var/lib/postgresql/data}"

notify_telegram() {
	status="$1"
	summary="$2"
	if [ -z "${TELEGRAM_ALERT_BOT_TOKEN:-}" ] || [ -z "${TELEGRAM_ALERT_CHAT_ID:-}" ]; then
		return 0
	fi
	payload=$(printf '{"chat_id":"%s","text":"[DENTE RF-PROD WAL-G] %s: %s"}' \
		"${TELEGRAM_ALERT_CHAT_ID}" "${status}" "${summary}")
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

validate_prereqs() {
	if [ -z "${WALG_S3_PREFIX:-}" ]; then
		echo "FATAL: WALG_S3_PREFIX is required" >&2
		exit 1
	fi
	if [ -z "${WALG_LIBSODIUM_KEY:-}" ] && [ -z "${WALG_LIBSODIUM_KEY_PATH:-}" ] && [ -z "${WALG_PGP_KEY_PATH:-}" ]; then
		echo "FATAL: Client-side encryption key (WALG_LIBSODIUM_KEY / WALG_PGP_KEY_PATH) is mandatory for 152-FZ" >&2
		exit 1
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

	date +"%Y-%m-%d" > "${LAST_FULL_MARKER}"
	write_heartbeat "full_backup" "ok"
	echo "[walg-cron] Encrypted full backup completed cleanly."
}

run_daemon_tick() {
	current_hour=$(date +"%H")
	today=$(date +"%Y-%m-%d")
	last_day=""
	if [ -f "${LAST_FULL_MARKER}" ]; then
		last_day=$(cat "${LAST_FULL_MARKER}" 2>/dev/null || true)
	fi

	if [ "${current_hour}" = "${NIGHTLY_HOUR_MSK}" ] && [ "${last_day}" != "${today}" ]; then
		run_full_backup
	else
		# S61/D2: heartbeat "ok" is only honest if WAL archiving itself is not
		# failing. When a postgres client is available (psql), compare
		# pg_stat_archiver.failed_count against the last observed value: growth
		# means segments are NOT leaving pg_wal, so report failure instead of
		# painting the heartbeat green. Without psql this check degrades to the
		# freshness+status gate in the sidecar healthcheck.
		if command -v psql >/dev/null 2>&1; then
			if ! failed_now=$(psql -tAc "SELECT failed_count FROM pg_stat_archiver" 2>/dev/null); then
				echo "[walg-cron] WARN: Unable to query pg_stat_archiver (database temporarily unavailable?)" >&2
				failed_now=""
			fi
			if [ -n "${failed_now}" ]; then
				failed_last=""
				[ -f "${HEARTBEAT_FILE%.json}-archiver-failed" ] && \
					failed_last=$(cat "${HEARTBEAT_FILE%.json}-archiver-failed" 2>/dev/null || true)
				if [ -n "${failed_last}" ] && [ "${failed_now}" -gt "${failed_last}" ] 2>/dev/null; then
					write_heartbeat "wal_archiver" "failed"
					notify_telegram "CRITICAL" "WAL archiver failed_count increased (${failed_last} -> ${failed_now}): segments are NOT leaving pg_wal"
					exit 1
				fi
				printf '%s' "${failed_now}" > "${HEARTBEAT_FILE%.json}-archiver-failed"
			fi
		fi
		write_heartbeat "wal_archiver_tick" "ok"
	fi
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
