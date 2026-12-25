#!/usr/bin/env sh
# ==============================================================================
# DENTE CRM — ZERO-PHI CONTROL PLANE PG18 BACKUP SIDECAR (G-2 / G-9)
# ==============================================================================
# Runs periodic fail-closed pg_dump -Fc backups for dente_control_plane:
#   1. Fails non-zero if PG connection env vars are missing.
#   2. Writes to a temporary file, verifies non-empty size AND valid pg_restore TOC.
#   3. Atomically moves verified archive + .sha256 checksum into BACKUP_DIR.
#   4. Emits JSON heartbeat (for Docker healthcheck) and Prometheus textfile metrics
#      consumed by DenteControlPlanePgBackupStale / DenteControlPlanePgBackupFailed.
#   5. Prunes archives older than CP_BACKUP_RETAIN_DAYS (default 90) ONLY after a
#      new verified backup succeeds.
# ==============================================================================

set -eu

BACKUP_DIR="${CP_BACKUP_DIR:-/var/backups/control-plane}"
METRICS_DIR="${CP_BACKUP_METRICS_DIR:-/var/lib/dente-cp-metrics}"
HEARTBEAT_FILE="${CP_BACKUP_HEARTBEAT_FILE:-/tmp/cp-backup-heartbeat.json}"
LAST_DUMP_MARKER="${CP_BACKUP_LAST_DUMP_MARKER:-/tmp/cp-backup-last-day}"
RETAIN_DAYS="${CP_BACKUP_RETAIN_DAYS:-90}"
NIGHTLY_HOUR_MSK="${CP_BACKUP_HOUR_MSK:-04}"
PROM_FILE="${METRICS_DIR}/control_plane_backup.prom"

validate_prereqs() {
	for required_var in PGHOST PGDATABASE PGUSER PGPASSWORD; do
		eval "val=\${${required_var}:-}"
		if [ -z "${val}" ]; then
			echo "FATAL: ${required_var} is required for control-plane pg_dump backup" >&2
			exit 1
		fi
	done
	case "${RETAIN_DAYS}" in
		''|*[!0-9]*)
			echo "FATAL: CP_BACKUP_RETAIN_DAYS must be a positive integer" >&2
			exit 1
			;;
	esac
	if [ "${RETAIN_DAYS}" -lt 1 ]; then
		echo "FATAL: CP_BACKUP_RETAIN_DAYS must be >= 1" >&2
		exit 1
	fi
}

write_heartbeat() {
	mode="$1"
	status="$2"
	size_bytes="${3:-0}"
	archive_name="${4:-}"
	now_iso=$(date -u +"%Y-%m-%dT%H:%M:%SZ")
	now_epoch=$(date -u +%s)
	tmp_hb="${HEARTBEAT_FILE}.tmp.$$"
	printf '{"mode":"%s","status":"%s","timestampIso":"%s","timestampEpoch":%s,"sizeBytes":%s,"archive":"%s"}\n' \
		"${mode}" "${status}" "${now_iso}" "${now_epoch}" "${size_bytes}" "${archive_name}" > "${tmp_hb}"
	mv "${tmp_hb}" "${HEARTBEAT_FILE}"
}

write_prom_metrics() {
	success_flag="$1"
	dump_epoch="$2"
	size_bytes="$3"
	mkdir -p "${METRICS_DIR}"
	tmp_prom="${PROM_FILE}.tmp.$$"
	{
		echo "# HELP dente_control_plane_last_pg_dump_timestamp_seconds Unix timestamp of last verified control-plane pg_dump."
		echo "# TYPE dente_control_plane_last_pg_dump_timestamp_seconds gauge"
		echo "dente_control_plane_last_pg_dump_timestamp_seconds ${dump_epoch}"
		echo "# HELP dente_control_plane_last_pg_dump_success 1 if last control-plane pg_dump verified cleanly, 0 otherwise."
		echo "# TYPE dente_control_plane_last_pg_dump_success gauge"
		echo "dente_control_plane_last_pg_dump_success ${success_flag}"
		echo "# HELP dente_control_plane_last_pg_dump_bytes Size in bytes of last verified control-plane pg_dump archive."
		echo "# TYPE dente_control_plane_last_pg_dump_bytes gauge"
		echo "dente_control_plane_last_pg_dump_bytes ${size_bytes}"
	} > "${tmp_prom}"
	mv "${tmp_prom}" "${PROM_FILE}"
}

read_last_success_epoch() {
	if [ -f "${PROM_FILE}" ]; then
		awk '/^dente_control_plane_last_pg_dump_timestamp_seconds / { print $2; found=1 } END { if (!found) print 0 }' "${PROM_FILE}"
		return 0
	fi
	echo "0"
}

run_dump() {
	mkdir -p "${BACKUP_DIR}"
	ts=$(date -u +"%Y%m%dT%H%M%SZ")
	archive_name="dente_control_plane_${ts}.dump"
	tmp_archive="${BACKUP_DIR}/.${archive_name}.tmp.$$"
	final_archive="${BACKUP_DIR}/${archive_name}"
	last_epoch=$(read_last_success_epoch)

	echo "[cp-pgdump] Starting pg_dump -Fc for ${PGDATABASE} on ${PGHOST}..."
	if ! pg_dump -h "${PGHOST}" -p "${PGPORT:-5432}" -U "${PGUSER}" -d "${PGDATABASE}" -Fc --no-owner --no-privileges -f "${tmp_archive}"; then
		rm -f "${tmp_archive}"
		write_heartbeat "pg_dump" "failed" 0 ""
		write_prom_metrics 0 "${last_epoch}" 0
		echo "[cp-pgdump] FATAL: pg_dump failed" >&2
		exit 1
	fi

	if [ ! -s "${tmp_archive}" ]; then
		rm -f "${tmp_archive}"
		write_heartbeat "pg_dump_empty" "failed" 0 ""
		write_prom_metrics 0 "${last_epoch}" 0
		echo "[cp-pgdump] FATAL: pg_dump produced an empty archive" >&2
		exit 1
	fi

	if ! pg_restore --list "${tmp_archive}" >/dev/null 2>&1; then
		rm -f "${tmp_archive}"
		write_heartbeat "pg_dump_corrupt" "failed" 0 ""
		write_prom_metrics 0 "${last_epoch}" 0
		echo "[cp-pgdump] FATAL: pg_restore --list rejected archive integrity" >&2
		exit 1
	fi

	size_bytes=$(wc -c < "${tmp_archive}" | tr -d ' ')
	if [ -z "${size_bytes}" ] || [ "${size_bytes}" -le 0 ] 2>/dev/null; then
		rm -f "${tmp_archive}"
		write_heartbeat "pg_dump_size_invalid" "failed" 0 ""
		write_prom_metrics 0 "${last_epoch}" 0
		echo "[cp-pgdump] FATAL: invalid backup archive size" >&2
		exit 1
	fi

	mv "${tmp_archive}" "${final_archive}"
	sha256sum "${final_archive}" > "${final_archive}.sha256"

	now_epoch=$(date -u +%s)
	TZ=UTC-3 date +"%Y-%m-%d" > "${LAST_DUMP_MARKER}"
	write_heartbeat "pg_dump" "ok" "${size_bytes}" "${archive_name}"
	write_prom_metrics 1 "${now_epoch}" "${size_bytes}"

	# Retention pruning runs strictly AFTER a new verified dump succeeds.
	find "${BACKUP_DIR}" -maxdepth 1 -type f \( -name 'dente_control_plane_*.dump' -o -name 'dente_control_plane_*.dump.sha256' \) -mtime +"${RETAIN_DAYS}" -delete
	echo "[cp-pgdump] Verified backup ${archive_name} (${size_bytes} bytes)."
}

run_daemon_tick() {
	utc_hour=$(date -u +"%H")
	utc_hour_num="${utc_hour#0}"
	current_hour_num=$(( (utc_hour_num + 3) % 24 ))
	current_hour=$(printf "%02d" "${current_hour_num}")
	today=$(TZ=UTC-3 date +"%Y-%m-%d")
	last_day=""
	if [ -f "${LAST_DUMP_MARKER}" ]; then
		last_day=$(cat "${LAST_DUMP_MARKER}" 2>/dev/null || true)
	fi

	if [ ! -f "${LAST_DUMP_MARKER}" ] || { [ "${current_hour}" = "${NIGHTLY_HOUR_MSK}" ] && [ "${last_day}" != "${today}" ]; }; then
		run_dump
		return 0
	fi

	# Keep heartbeat honest: verify PostgreSQL reachability and preserve last verified dump timestamp.
	last_epoch=$(read_last_success_epoch)
	if ! pg_isready -h "${PGHOST}" -p "${PGPORT:-5432}" -U "${PGUSER}" -d "${PGDATABASE}" >/dev/null 2>&1; then
		write_heartbeat "pg_check" "failed" 0 ""
		write_prom_metrics 0 "${last_epoch}" 0
		echo "[cp-pgdump] WARN: control-plane PostgreSQL is unreachable" >&2
		exit 1
	fi

	latest_size=0
	if [ -f "${PROM_FILE}" ]; then
		latest_size=$(awk '/^dente_control_plane_last_pg_dump_bytes / { print $2; found=1 } END { if (!found) print 0 }' "${PROM_FILE}")
	fi
	write_heartbeat "idle_tick" "ok" "${latest_size}" ""
}

main() {
	validate_prereqs
	case "${1:---dump}" in
		--daemon-tick)
			run_daemon_tick
			;;
		--dump)
			run_dump
			;;
		*)
			echo "Usage: $0 [--dump | --daemon-tick]" >&2
			exit 2
			;;
	esac
}

main "$@"
