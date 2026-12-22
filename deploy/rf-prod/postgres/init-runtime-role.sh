#!/bin/sh
# ==============================================================================
# DENTE RF-PROD — PG18 RUNTIME APPLICATION ROLE (NOSUPERUSER / NOBYPASSRLS)
# ==============================================================================
# Stock postgres:18-bookworm creates POSTGRES_USER with rolsuper=true AND
# rolbypassrls=true — which silently bypasses FORCE RLS on 100% of tenant tables!
#
# This initdb script provisions a dedicated least-privilege runtime role for
# dente-api-1 / dente-api-2 strictly with NOSUPERUSER NOBYPASSRLS, while keeping
# POSTGRES_USER solely for migrations, maintenance, and WAL-G backups.
# ==============================================================================

set -eu

RUNTIME_USER="${PG_TENANT_APP_USER:?PG_TENANT_APP_USER is required}"
RUNTIME_PASSWORD="${PG_TENANT_APP_PASSWORD:?PG_TENANT_APP_PASSWORD is required}"
TARGET_DB="${POSTGRES_DB:-dente_tenant_med}"
OWNER_USER="${POSTGRES_USER:?POSTGRES_USER is required}"

if [ "${RUNTIME_USER}" = "${OWNER_USER}" ] || [ "${RUNTIME_USER}" = "postgres" ]; then
	echo "FATAL: PG_TENANT_APP_USER ('${RUNTIME_USER}') must be distinct from admin/superuser role '${OWNER_USER}'." >&2
	exit 1
fi

psql -v ON_ERROR_STOP=1 \
	--username "${OWNER_USER}" \
	--dbname "${TARGET_DB}" \
	-v runtime_user="${RUNTIME_USER}" \
	-v runtime_password="${RUNTIME_PASSWORD}" \
	-v owner_user="${OWNER_USER}" \
	-v target_db="${TARGET_DB}" <<-'EOSQL'
SELECT format(
	'CREATE ROLE %I WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION INHERIT',
	:'runtime_user',
	:'runtime_password'
)
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'runtime_user')
\gexec

SELECT format(
	'ALTER ROLE %I WITH LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION INHERIT',
	:'runtime_user',
	:'runtime_password'
)
\gexec

SELECT format('GRANT CONNECT ON DATABASE %I TO %I', :'target_db', :'runtime_user')
\gexec
SELECT format('GRANT USAGE ON SCHEMA public TO %I', :'runtime_user')
\gexec
SELECT format('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO %I', :'runtime_user')
\gexec
SELECT format('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO %I', :'runtime_user')
\gexec
SELECT format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO %I', :'owner_user', :'runtime_user')
\gexec
SELECT format('ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO %I', :'owner_user', :'runtime_user')
\gexec
EOSQL

# Verify privilege bits directly against pg_roles using psql variable binding (safe quoting)
UNSAFE_ROLE=$(psql -v ON_ERROR_STOP=1 --username "${OWNER_USER}" --dbname "${TARGET_DB}" \
	-v runtime_user="${RUNTIME_USER}" -tAc \
	"SELECT CASE WHEN rolsuper OR rolbypassrls THEN 'UNSAFE' ELSE 'OK' END FROM pg_roles WHERE rolname = :'runtime_user';")
if [ "${UNSAFE_ROLE}" != "OK" ]; then
	echo "FATAL: Runtime role '${RUNTIME_USER}' privilege check failed (${UNSAFE_ROLE})." >&2
	exit 1
fi

echo "[init-runtime-role] Provisioned least-privilege role '${RUNTIME_USER}' (NOSUPERUSER NOBYPASSRLS) on '${TARGET_DB}'."
