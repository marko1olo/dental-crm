#!/bin/sh
# ==============================================================================
# DENTE RF-PROD — READ-ONLY SAFE PGBOUNCER ENTRYPOINT
# ==============================================================================
# Materializes pgbouncer.ini and mode-0600 userlist.txt exclusively on RAM tmpfs
# (/tmp/pgbouncer) so the container runs with read_only: true and zero secrets on disk.
# ==============================================================================

set -eu

PG_HOST="${PG_HOST:-pg18-tenant}"
PG_PORT="${PG_PORT:-5432}"
PG_TENANT_DB="${PG_TENANT_DB:-dente_tenant_med}"
PG_TENANT_APP_USER="${PG_TENANT_APP_USER:?PG_TENANT_APP_USER is required}"
PG_TENANT_APP_PASSWORD="${PG_TENANT_APP_PASSWORD:?PG_TENANT_APP_PASSWORD is required}"

umask 077
mkdir -p /tmp/pgbouncer

# Escape double-quotes inside userlist password safely
ESCAPED_PASS=$(printf '%s' "${PG_TENANT_APP_PASSWORD}" | sed 's/"/""/g')
printf '"%s" "%s"\n' "${PG_TENANT_APP_USER}" "${ESCAPED_PASS}" > /tmp/pgbouncer/userlist.txt
chmod 600 /tmp/pgbouncer/userlist.txt

sed \
	-e "s|__PG_HOST__|${PG_HOST}|g" \
	-e "s|__PG_PORT__|${PG_PORT}|g" \
	-e "s|__PG_TENANT_DB__|${PG_TENANT_DB}|g" \
	/etc/pgbouncer-config/pgbouncer.ini > /tmp/pgbouncer/pgbouncer.ini
chmod 600 /tmp/pgbouncer/pgbouncer.ini

exec pgbouncer /tmp/pgbouncer/pgbouncer.ini
