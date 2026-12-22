#!/bin/sh
# ==============================================================================
# DENTE RF-PROD — archive_command WRAPPER (S61/D1 + D2 companion)
# ==============================================================================
# postgresql.conf: archive_command = '/opt/dente/bin/dente-wal-push.sh %p %f'
#
# Pushes the WAL segment with wal-g and records the epoch of the last
# SUCCESSFUL push to the container tmpfs (/tmp:rw in compose). The pg18-tenant
# healthcheck reads this marker: a stale marker means WAL archiving stalled
# while pg_isready can still be green — exactly the failure mode S61/D2 called
# out as a dead gate. On a truly idle database no segment is archived and no
# marker exists, which is not a failure, so the healthcheck treats an ABSENT
# marker as pass and only ages an EXISTING one.
#
# POSIX sh; %p = path, %f = file name (both quoted by postgres).
# ==============================================================================

set -eu

if wal-g wal-push "$1"; then
	# Atomic-ish marker write on tmpfs; keep the file name stable for the healthcheck.
	tmp_marker="/tmp/walg-last-successful-push.tmp.$$"
	date -u +%s > "${tmp_marker}"
	mv "${tmp_marker}" /tmp/walg-last-successful-push
	exit 0
fi

echo "[dente-wal-push] wal-g wal-push FAILED for $2" >&2
exit 1
