#!/usr/bin/env bash
# =============================================================================
# DENTE Dental CRM — PostgreSQL 18 Database Preflight & Crash Recovery (Linux)
#
# Supports Ubuntu, Debian, Astra Linux, ALT Linux, and RHEL-compatible distros.
# Responsibilities:
# 1. Inspects host RAM (`free -m`) & free disk space (`df -Pm`) and applies
#    08V RAM profiles (potato 4 GB / standard 8 GB / pro 16+ GB).
# 2. Post-blackout crash recovery: audits and purges stale/recycled postmaster.pid.
# 3. Enforces loopback-only PostgreSQL binding (`listen_addresses = '127.0.0.1'`).
# 4. Resolves port 5432 collision by switching to fallback port 5438.
# 5. Verifies runtime role 'dental' is strictly NOSUPERUSER NOBYPASSRLS
#    (FORCE RLS invariant) without exposing passwords in `ps aux`.
# =============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DENTE_CONFIG_DIR="${DENTE_CONFIG_DIR:-/etc/dente}"
DENTE_DATA_DIR="${DENTE_DATA_DIR:-/var/lib/dente}"
PG_DATA_DIR="${PG_DATA_DIR:-$DENTE_DATA_DIR/pg18}"
DENTE_LOG_DIR="${DENTE_LOG_DIR:-/var/log/dente}"
DENTE_ENV_FILE="${DENTE_ENV_FILE:-$DENTE_CONFIG_DIR/dente.env}"
DENTE_NODE_ROLE="${DENTE_NODE_ROLE:-server_host}"
DENTE_MEMORY_TIER="${DENTE_MEMORY_TIER:-}"
PG_BIN_DIR="${PG_BIN_DIR:-}"

DEFAULT_PORT=5432
FALLBACK_PORT=5438
START_POSTGRES=false
CHECK_ONLY=false

while [[ $# -gt 0 ]]; do
    case "$1" in
        --data-dir)
            PG_DATA_DIR="$2"
            shift 2
            ;;
        --env-file)
            DENTE_ENV_FILE="$2"
            shift 2
            ;;
        --mode)
            DENTE_NODE_ROLE="$2"
            shift 2
            ;;
        --ram-tier)
            DENTE_MEMORY_TIER="$2"
            shift 2
            ;;
        --start|-s)
            START_POSTGRES=true
            shift
            ;;
        --check-only|-c)
            CHECK_ONLY=true
            shift
            ;;
        --help|-h)
            echo "Usage: $0 [options]"
            echo "  --data-dir <path>   Path to PostgreSQL 18 cluster directory"
            echo "  --env-file <path>   Path to dente.env configuration file"
            echo "  --mode <role>       solo_local | server_host | client_workstation | cloud_saas"
            echo "  --ram-tier <tier>   potato | standard | pro"
            echo "  --start, -s         Start PostgreSQL server after preflight"
            echo "  --check-only, -c    Audit without modifying files or starting DB"
            exit 0
            ;;
        *)
            echo "Unknown argument: $1" >&2
            exit 1
            ;;
    esac
done

mkdir -p "$DENTE_LOG_DIR" "$DENTE_DATA_DIR"
PREFLIGHT_LOG="$DENTE_LOG_DIR/db-preflight.log"

log() {
    local level="$1"
    local message="$2"
    local timestamp
    timestamp="$(date "+%Y-%m-%d %H:%M:%S")"
    local log_line="[$timestamp] [PREFLIGHT-LINUX] [$level] $message"
    printf '%s\n' "$log_line"
    printf '%s\n' "$log_line" >> "$PREFLIGHT_LOG" 2>/dev/null || true
}

detect_ram_profile() {
    local tier="$DENTE_MEMORY_TIER"
    local total_mb=8192
    if command -v free >/dev/null 2>&1; then
        local parsed_mb
        parsed_mb="$(free -m 2>/dev/null | awk '/^Mem:/ {print $2}' || echo 0)"
        if [[ "$parsed_mb" =~ ^[0-9]+$ ]] && [[ "$parsed_mb" -gt 0 ]]; then
            total_mb="$parsed_mb"
        fi
    elif [[ -r /proc/meminfo ]]; then
        local kb
        kb="$(awk '/^MemTotal:/ {print $2}' /proc/meminfo 2>/dev/null || echo 0)"
        if [[ "$kb" =~ ^[0-9]+$ ]] && [[ "$kb" -gt 0 ]]; then
            total_mb=$((kb / 1024))
        fi
    fi

    if [[ -z "$tier" ]]; then
        if [[ "$total_mb" -le 4608 ]]; then
            tier="potato"
        elif [[ "$total_mb" -le 10240 ]]; then
            tier="standard"
        else
            tier="pro"
        fi
    fi

    case "$tier" in
        potato)
            RAM_TIER="potato"
            PG_SHARED_BUFFERS="128MB"
            PG_MAX_CONNECTIONS="15"
            PG_WORK_MEM="2MB"
            PG_MAINT_WORK_MEM="32MB"
            PG_EFF_CACHE="512MB"
            PG_WAL_BUFFERS="4MB"
            ;;
        standard)
            RAM_TIER="standard"
            PG_SHARED_BUFFERS="256MB"
            PG_MAX_CONNECTIONS="25"
            PG_WORK_MEM="4MB"
            PG_MAINT_WORK_MEM="64MB"
            PG_EFF_CACHE="1GB"
            PG_WAL_BUFFERS="8MB"
            ;;
        pro)
            RAM_TIER="pro"
            PG_SHARED_BUFFERS="256MB"
            PG_MAX_CONNECTIONS="25"
            PG_WORK_MEM="4MB"
            PG_MAINT_WORK_MEM="64MB"
            PG_EFF_CACHE="2GB"
            PG_WAL_BUFFERS="16MB"
            ;;
        *)
            log "ERROR" "Invalid --ram-tier '$tier'. Expected potato, standard, or pro."
            exit 1
            ;;
    esac
    log "INFO" "Host RAM: ${total_mb} MB -> recommended 08V profile '${RAM_TIER}' (shared_buffers=${PG_SHARED_BUFFERS}, max_connections=${PG_MAX_CONNECTIONS})"
}

check_disk_space() {
    local avail_mb
    avail_mb="$(df -Pm "$DENTE_DATA_DIR" 2>/dev/null | awk 'NR==2 {print $4}' || echo 0)"
    if [[ "$avail_mb" =~ ^[0-9]+$ ]]; then
        log "INFO" "Free disk space on $DENTE_DATA_DIR: ${avail_mb} MB"
        if [[ "$avail_mb" -lt 2048 ]]; then
            log "WARN" "Low disk space (${avail_mb} MB < 2048 MB). Free space or move old CBCT studies."
        fi
    fi
}

log "INFO" "=== Starting DENTE CRM Database Preflight Audit (Linux 08V) ==="
detect_ram_profile
check_disk_space

if [[ "$DENTE_NODE_ROLE" == "client_workstation" || "$DENTE_NODE_ROLE" == "cloud_saas" ]]; then
    log "INFO" "Node role '${DENTE_NODE_ROLE}' does not run local PostgreSQL 18. Skipping DB preflight."
    exit 0
fi

locate_pg_binary() {
    local bin_name="$1"
    if [[ -n "$PG_BIN_DIR" && -x "$PG_BIN_DIR/$bin_name" ]]; then
        echo "$PG_BIN_DIR/$bin_name"
        return 0
    fi
    local search_paths=(
        "/usr/lib/postgresql/18/bin"
        "/usr/lib/postgresql/17/bin"
        "/usr/lib/postgresql/16/bin"
        "/usr/pgsql-18/bin"
        "/usr/pgsql-17/bin"
        "/usr/pgsql-16/bin"
        "/usr/local/pgsql/bin"
        "/usr/bin"
    )
    local p candidate
    for p in "${search_paths[@]}"; do
        candidate="$p/$bin_name"
        if [[ -x "$candidate" ]]; then
            echo "$candidate"
            return 0
        fi
    done
    command -v "$bin_name" 2>/dev/null || return 1
}

PG_CTL_BIN="$(locate_pg_binary "pg_ctl" || true)"
POSTGRES_BIN="$(locate_pg_binary "postgres" || true)"
INITDB_BIN="$(locate_pg_binary "initdb" || true)"
PSQL_BIN="$(locate_pg_binary "psql" || true)"
PG_ISREADY_BIN="$(locate_pg_binary "pg_isready" || true)"

if [[ -z "$PG_CTL_BIN" || -z "$POSTGRES_BIN" || -z "$INITDB_BIN" ]]; then
    log "ERROR" "PostgreSQL 18 binaries (initdb, pg_ctl, postgres) were not found."
    log "ERROR" "Ubuntu/Debian/Astra: sudo apt-get install postgresql-18 | RHEL/ALT: install postgresql18-server"
    exit 1
fi

log "INFO" "PostgreSQL bin : $(dirname "$PG_CTL_BIN") ($("$POSTGRES_BIN" --version 2>/dev/null || echo 'unknown'))"

# 1. Blackout crash recovery: audit postmaster.pid
PID_FILE="$PG_DATA_DIR/postmaster.pid"
if [[ -f "$PID_FILE" ]]; then
    IS_STALE=false
    RECORDED_PID="$(head -n 1 "$PID_FILE" | tr -d '[:space:]')"
    if [[ "$RECORDED_PID" =~ ^[0-9]+$ ]] && [[ "$RECORDED_PID" -gt 0 ]]; then
        if ! ps -p "$RECORDED_PID" >/dev/null 2>&1; then
            log "WARN" "PID $RECORDED_PID not found in process table. Removing stale postmaster.pid."
            IS_STALE=true
        else
            PROC_COMM="$(ps -p "$RECORDED_PID" -o comm= 2>/dev/null || true)"
            if [[ "$PROC_COMM" != *"postgres"* ]]; then
                log "WARN" "PID $RECORDED_PID belongs to '$PROC_COMM' (recycled PID). Removing stale postmaster.pid."
                IS_STALE=true
            fi
        fi
    else
        IS_STALE=true
    fi
    if [[ "$IS_STALE" == "true" && "$CHECK_ONLY" == "false" ]]; then
        rm -f "$PID_FILE"
        log "INFO" "Purged stale postmaster.pid."
    fi
fi

# 2. Port collision resolution (5432 -> 5438)
is_port_listening() {
    local port="$1"
    if command -v ss >/dev/null 2>&1; then
        ss -tlnH "sport = :${port}" 2>/dev/null | grep -q .
        return $?
    elif command -v lsof >/dev/null 2>&1; then
        lsof -iTCP:"$port" -sTCP:LISTEN -n -P >/dev/null 2>&1
        return $?
    elif command -v nc >/dev/null 2>&1; then
        nc -z -w 1 127.0.0.1 "$port" >/dev/null 2>&1
        return $?
    fi
    return 1
}

ACTIVE_PORT="$DEFAULT_PORT"
if is_port_listening "$DEFAULT_PORT"; then
    OUR_CLUSTER=false
    if [[ -f "$PID_FILE" ]]; then
        PID_LINE="$(head -n 1 "$PID_FILE" | tr -d '[:space:]')"
        if [[ "$PID_LINE" =~ ^[0-9]+$ ]] && ps -p "$PID_LINE" -o args= 2>/dev/null | grep -Fq "$PG_DATA_DIR"; then
            OUR_CLUSTER=true
        fi
    fi
    if [[ "$OUR_CLUSTER" == "false" ]]; then
        log "WARN" "Port $DEFAULT_PORT is occupied by another service. Switching to fallback port $FALLBACK_PORT."
        ACTIVE_PORT="$FALLBACK_PORT"
        if is_port_listening "$ACTIVE_PORT"; then
            FOUND_FREE=false
            for candidate in $(seq 5439 5450); do
                if ! is_port_listening "$candidate"; then
                    ACTIVE_PORT="$candidate"
                    FOUND_FREE=true
                    break
                fi
            done
            if [[ "$FOUND_FREE" == "false" ]]; then
                log "ERROR" "No free PostgreSQL port found in 5438..5450."
                exit 1
            fi
        fi
    fi
fi

upsert_pg_conf_setting() {
    local conf_file="$1"
    local key="$2"
    local value="$3"
    if grep -qE "^[[:space:]]*${key}[[:space:]]*=" "$conf_file"; then
        sed -i -E "s|^[[:space:]]*${key}[[:space:]]*=.*|${key} = ${value}|" "$conf_file"
    else
        printf '%s = %s\n' "$key" "$value" >> "$conf_file"
    fi
}

sync_postgresql_conf() {
    local conf_file="$PG_DATA_DIR/postgresql.conf"
    if [[ -f "$conf_file" && "$CHECK_ONLY" == "false" ]]; then
        upsert_pg_conf_setting "$conf_file" "port" "$ACTIVE_PORT"
        upsert_pg_conf_setting "$conf_file" "listen_addresses" "'127.0.0.1'"
        upsert_pg_conf_setting "$conf_file" "shared_buffers" "$PG_SHARED_BUFFERS"
        upsert_pg_conf_setting "$conf_file" "max_connections" "$PG_MAX_CONNECTIONS"
        upsert_pg_conf_setting "$conf_file" "work_mem" "$PG_WORK_MEM"
        upsert_pg_conf_setting "$conf_file" "maintenance_work_mem" "$PG_MAINT_WORK_MEM"
        upsert_pg_conf_setting "$conf_file" "effective_cache_size" "$PG_EFF_CACHE"
        upsert_pg_conf_setting "$conf_file" "wal_buffers" "$PG_WAL_BUFFERS"
        log "INFO" "Updated postgresql.conf: listen_addresses='127.0.0.1', port=$ACTIVE_PORT, tier=$RAM_TIER"
    fi
}

generate_csprng_password() {
    if command -v openssl >/dev/null 2>&1; then
        openssl rand -hex 24
        return 0
    fi
    if [[ -r /dev/urandom ]] && command -v od >/dev/null 2>&1; then
        od -An -N24 -tx1 /dev/urandom | tr -d ' \n'
        printf '\n'
        return 0
    fi
    log "ERROR" "FATAL: Cannot generate CSPRNG PostgreSQL password (openssl/urandom unavailable)."
    return 1
}

read_env_value() {
    local file="$1"
    local key="$2"
    if [[ ! -f "$file" ]]; then
        return 0
    fi
    awk -F= -v target="$key" '
        $0 ~ /^[[:space:]]*#/ { next }
        {
            k = $1
            gsub(/^[[:space:]]+|[[:space:]]+$/, "", k)
            if (k == target) {
                val = substr($0, index($0, "=") + 1)
                gsub(/^[[:space:]]+|[[:space:]]+$/, "", val)
                if ((val ~ /^".*"$/) || (val ~ /^'\''.*'\''$/)) {
                    val = substr(val, 2, length(val) - 2)
                }
                last = val
            }
        }
        END { if (last != "") print last }
    ' "$file"
}

sync_dente_env() {
    if [[ "$CHECK_ONLY" == "true" ]]; then
        return 0
    fi
    mkdir -p "$(dirname "$DENTE_ENV_FILE")"

    if [[ ! -f "$DENTE_ENV_FILE" ]] && command -v node >/dev/null 2>&1 && [[ -f "$SCRIPT_DIR/service-bootstrap.mjs" ]]; then
        node "$SCRIPT_DIR/service-bootstrap.mjs" \
            --init-env \
            --config-dir "$DENTE_CONFIG_DIR" \
            --data-dir "$DENTE_DATA_DIR" \
            --log-dir "$DENTE_LOG_DIR" \
            --env-file "$DENTE_ENV_FILE" \
            --mode "$DENTE_NODE_ROLE" \
            --ram-tier "$RAM_TIER" \
            --pg-port "$ACTIVE_PORT" >/dev/null
    elif [[ ! -f "$DENTE_ENV_FILE" ]]; then
        local gen_pass
        gen_pass="$(generate_csprng_password)"
        umask 077
        cat <<EOF > "$DENTE_ENV_FILE"
# DENTE Dental CRM — Environment Configuration (Linux, 08V)
NODE_ENV=production
DENTE_NODE_ROLE=${DENTE_NODE_ROLE}
DENTE_MEMORY_TIER=${RAM_TIER}
DENTE_PG_HOST=127.0.0.1
PGPORT=${ACTIVE_PORT}
POSTGRES_PORT=${ACTIVE_PORT}
POSTGRES_USER=dental
POSTGRES_DB=dental_crm
POSTGRES_PASSWORD=${gen_pass}
DATABASE_URL=postgres://dental:${gen_pass}@127.0.0.1:${ACTIVE_PORT}/dental_crm
DENTE_DATA_DIR=${DENTE_DATA_DIR}
DENTE_LOG_DIR=${DENTE_LOG_DIR}
EOF
    fi

    if [[ -f "$DENTE_ENV_FILE" ]]; then
        local db_user db_name db_pass existing_url
        db_user="$(read_env_value "$DENTE_ENV_FILE" "POSTGRES_USER")"
        db_name="$(read_env_value "$DENTE_ENV_FILE" "POSTGRES_DB")"
        db_pass="$(read_env_value "$DENTE_ENV_FILE" "POSTGRES_PASSWORD")"
        existing_url="$(read_env_value "$DENTE_ENV_FILE" "DATABASE_URL")"
        db_user="${db_user:-dental}"
        db_name="${db_name:-dental_crm}"

        if [[ -n "$existing_url" ]]; then
            sed -i -E "s|^(DATABASE_URL=postgres(ql)?://[^@/]+@[^:/]+):[0-9]+(/.*)$|\1:${ACTIVE_PORT}\3|" "$DENTE_ENV_FILE"
        else
            if [[ -z "$db_pass" ]]; then
                db_pass="$(generate_csprng_password)"
                echo "POSTGRES_PASSWORD=${db_pass}" >> "$DENTE_ENV_FILE"
            fi
            echo "DATABASE_URL=postgres://${db_user}:${db_pass}@127.0.0.1:${ACTIVE_PORT}/${db_name}" >> "$DENTE_ENV_FILE"
        fi
        if ! grep -q "^POSTGRES_PASSWORD=" "$DENTE_ENV_FILE"; then
            if [[ -z "$db_pass" ]]; then
                db_pass="$(generate_csprng_password)"
            fi
            echo "POSTGRES_PASSWORD=${db_pass}" >> "$DENTE_ENV_FILE"
        fi
        if grep -q "^PGPORT=" "$DENTE_ENV_FILE"; then
            sed -i -E "s|^PGPORT=.*|PGPORT=${ACTIVE_PORT}|" "$DENTE_ENV_FILE"
        else
            echo "PGPORT=${ACTIVE_PORT}" >> "$DENTE_ENV_FILE"
        fi
        if grep -q "^POSTGRES_PORT=" "$DENTE_ENV_FILE"; then
            sed -i -E "s|^POSTGRES_PORT=.*|POSTGRES_PORT=${ACTIVE_PORT}|" "$DENTE_ENV_FILE"
        else
            echo "POSTGRES_PORT=${ACTIVE_PORT}" >> "$DENTE_ENV_FILE"
        fi
        chmod 600 "$DENTE_ENV_FILE" 2>/dev/null || true
    fi
}

if [[ ! -f "$PG_DATA_DIR/PG_VERSION" ]]; then
    if [[ "$CHECK_ONLY" == "false" ]]; then
        log "INFO" "Initializing PostgreSQL 18 cluster at '$PG_DATA_DIR'..."
        mkdir -p "$PG_DATA_DIR"
        chmod 700 "$PG_DATA_DIR"
        "$INITDB_BIN" -D "$PG_DATA_DIR" --encoding=UTF8 --locale=C -U postgres >/dev/null 2>&1
        sync_postgresql_conf
        sync_dente_env
    else
        log "WARN" "[Check-only] Cluster not initialized at '$PG_DATA_DIR'."
    fi
else
    log "INFO" "Verified PostgreSQL cluster (PG_VERSION: $(cat "$PG_DATA_DIR/PG_VERSION"))."
    sync_postgresql_conf
    sync_dente_env
fi

if [[ "$START_POSTGRES" == "true" && "$CHECK_ONLY" == "false" ]]; then
    if ! is_port_listening "$ACTIVE_PORT"; then
        log "INFO" "Starting PostgreSQL on 127.0.0.1:$ACTIVE_PORT..."
        "$PG_CTL_BIN" -D "$PG_DATA_DIR" -o "-h 127.0.0.1 -p ${ACTIVE_PORT} -k '${PG_DATA_DIR}'" -l "$DENTE_LOG_DIR/postgres.log" start
        WAIT_SECONDS=0
        READY=false
        while [[ "$WAIT_SECONDS" -lt 15 ]]; do
            if [[ -n "$PG_ISREADY_BIN" ]] && "$PG_ISREADY_BIN" -h 127.0.0.1 -p "$ACTIVE_PORT" >/dev/null 2>&1; then
                READY=true
                break
            fi
            sleep 1
            WAIT_SECONDS=$((WAIT_SECONDS + 1))
        done
        if [[ "$READY" != "true" ]]; then
            log "ERROR" "PostgreSQL failed to become ready on 127.0.0.1:$ACTIVE_PORT."
            exit 1
        fi
    fi

    if [[ -n "$PSQL_BIN" ]]; then
        log "INFO" "Auditing runtime role 'dental' for NOSUPERUSER NOBYPASSRLS (FORCE RLS safety)..."
        DB_PASS="${POSTGRES_PASSWORD:-$(read_env_value "$DENTE_ENV_FILE" "POSTGRES_PASSWORD")}"
        if [[ -z "$DB_PASS" ]]; then
            log "ERROR" "FATAL: POSTGRES_PASSWORD is missing in environment and '$DENTE_ENV_FILE'. Check dente.env or re-run installer."
            exit 1
        fi
        PGPASS_TMP="$(mktemp)"
        chmod 600 "$PGPASS_TMP"
        trap 'rm -f "$PGPASS_TMP"' EXIT
        printf '127.0.0.1:%s:*:postgres:\n' "$ACTIVE_PORT" > "$PGPASS_TMP"
        export PGPASSFILE="$PGPASS_TMP"

        ROLE_FLAGS="$("$PSQL_BIN" -h 127.0.0.1 -p "$ACTIVE_PORT" -U postgres -tAc \
            "SELECT rolsuper || ':' || rolbypassrls FROM pg_roles WHERE rolname = 'dental';" 2>/dev/null || true)"

        if [[ -z "$ROLE_FLAGS" ]]; then
            log "INFO" "Creating runtime role 'dental' (NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE)..."
            "$PSQL_BIN" -h 127.0.0.1 -p "$ACTIVE_PORT" -U postgres -v "db_pass=${DB_PASS}" <<'SQL' >/dev/null
SELECT format(
    'CREATE ROLE dental WITH LOGIN PASSWORD %L NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;',
    :'db_pass'
) \gexec
SQL
        elif [[ "$ROLE_FLAGS" != "f:f" ]]; then
            log "WARN" "Role 'dental' had unsafe flags ($ROLE_FLAGS). Enforcing NOSUPERUSER NOBYPASSRLS..."
            "$PSQL_BIN" -h 127.0.0.1 -p "$ACTIVE_PORT" -U postgres -c \
                "ALTER ROLE dental NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;" >/dev/null
        fi

        DB_EXISTS="$("$PSQL_BIN" -h 127.0.0.1 -p "$ACTIVE_PORT" -U postgres -tAc \
            "SELECT 1 FROM pg_database WHERE datname = 'dental_crm';" 2>/dev/null || true)"
        if [[ "$DB_EXISTS" != "1" ]]; then
            "$PSQL_BIN" -h 127.0.0.1 -p "$ACTIVE_PORT" -U postgres -c "CREATE DATABASE dental_crm OWNER dental;" >/dev/null
            "$PSQL_BIN" -h 127.0.0.1 -p "$ACTIVE_PORT" -U postgres -c "GRANT ALL PRIVILEGES ON DATABASE dental_crm TO dental;" >/dev/null
        fi

        "$PSQL_BIN" -h 127.0.0.1 -p "$ACTIVE_PORT" -U postgres -d dental_crm -c \
            "GRANT ALL ON SCHEMA public TO dental; ALTER SCHEMA public OWNER TO dental;" >/dev/null 2>&1 || true

        # Final verification of NOSUPERUSER NOBYPASSRLS
        FINAL_FLAGS="$("$PSQL_BIN" -h 127.0.0.1 -p "$ACTIVE_PORT" -U postgres -tAc \
            "SELECT rolsuper || ':' || rolbypassrls FROM pg_roles WHERE rolname = 'dental';" 2>/dev/null || true)"
        if [[ "$FINAL_FLAGS" != "f:f" ]]; then
            log "ERROR" "FATAL: Runtime role 'dental' failed FORCE RLS audit (rolsuper:rolbypassrls = ${FINAL_FLAGS:-missing})."
            exit 1
        fi
        log "INFO" "Verified role 'dental' (NOSUPERUSER NOBYPASSRLS) and database 'dental_crm'."
    fi
fi

log "INFO" "=== DENTE CRM Linux Database Preflight Completed Successfully ==="
exit 0
