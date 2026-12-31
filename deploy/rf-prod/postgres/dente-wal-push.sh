#!/bin/sh
# ==============================================================================
# DENTE RF-PROD — archive_command WRAPPER (S61/D1 + D2 companion)
# ==============================================================================
# postgresql.conf: archive_command = '/opt/dente/bin/dente-wal-push.sh %p %f'
#
# Pushes the WAL segment with wal-g and records an honest status marker on
# container tmpfs (/tmp:rw in compose):
#   - /tmp/walg-last-successful-push (epoch seconds, updated ONLY on success)
#   - /tmp/walg-archive-status (status=ok|failed, ts=<epoch>, segment=<name>)
# The pg18-tenant healthcheck fails immediately on status=failed and never
# treats an absent marker alone as healthy.
#
# POSIX sh; %p = path, %f = file name (both quoted by postgres).
# ==============================================================================

set -eu

now_epoch="$(date -u +%s)"
status_file="/tmp/walg-archive-status"
tmp_status="${status_file}.tmp.$$"

if wal-g wal-push "$1"; then
	tmp_marker="/tmp/walg-last-successful-push.tmp.$$"
	printf '%s\n' "${now_epoch}" > "${tmp_marker}"
	mv "${tmp_marker}" /tmp/walg-last-successful-push
	printf 'status=ok ts=%s segment=%s\n' "${now_epoch}" "$2" > "${tmp_status}"
	mv "${tmp_status}" "${status_file}"
	exit 0
fi

printf 'status=failed ts=%s segment=%s\n' "${now_epoch}" "$2" > "${tmp_status}"
mv "${tmp_status}" "${status_file}"
echo "[dente-wal-push] wal-g wal-push FAILED for $2" >&2
exit 1
