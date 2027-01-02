#!/usr/bin/env bash
# ==============================================================================
# DENTE CRM — RF Production Rolling Deploy & Auto-Rollback (Node 1: PHI Contour)
# ==============================================================================
# Safe zero-downtime deployment sequence:
#   1. Pre-flight env validation (scripts/preflight-env-check.mjs) + direct DB URL check
#   2. WAL-G freshness verification (/tmp/walg-last-successful-push < 900s + heartbeat)
#   3. Snapshot PREV_API_TAG / PREV_WEB_TAG from currently running containers (or tags)
#   4. Optional image build (--skip-build to deploy pre-built/pulled images)
#   5. Expand-only migrations via DATABASE_MIGRATE_URL (fallback DATABASE_DIRECT_URL in dev only, bypasses PgBouncer :6432!)
#   6. Rolling update 1 replica at a time:
#        dente-api-1 -> GET /api/health/ready == 200 (60s)
#        dente-api-2 -> GET /api/health/ready == 200 (60s)
#        dente-web   -> retain previous /assets/* for 7 days -> ready == 200 (60s)
#   7. Automatic rollback() to PREV_*_TAG on any rollout or readiness failure.
#
# Usage:
#   ./deploy.sh [--dry-run] [--skip-build] [--skip-ntp] [--skip-walg-check] [--env-file .env]
# ==============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

COMPOSE_FILE="${COMPOSE_FILE:-$SCRIPT_DIR/docker-compose.prod.yml}"
PREFLIGHT_SCRIPT="${PREFLIGHT_SCRIPT:-$SCRIPT_DIR/scripts/preflight-env-check.mjs}"
ENV_FILE="${ENV_FILE:-$SCRIPT_DIR/.env}"
DRY_RUN=0
SKIP_BUILD=0
SKIP_NTP=0
SKIP_WALG_CHECK=0

READY_TIMEOUT_SECONDS="${READY_TIMEOUT_SECONDS:-60}"
READY_POLL_INTERVAL_SECONDS="${READY_POLL_INTERVAL_SECONDS:-2}"
WALG_PUSH_MAX_AGE_SECONDS="${WALG_PUSH_MAX_AGE_SECONDS:-900}"
WALG_HEARTBEAT_MAX_AGE_SECONDS="${WALG_HEARTBEAT_MAX_AGE_SECONDS:-600}"
WEB_ASSETS_RETAIN_DAYS="${WEB_ASSETS_RETAIN_DAYS:-7}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    --skip-build)
      SKIP_BUILD=1
      shift
      ;;
    --skip-ntp)
      SKIP_NTP=1
      shift
      ;;
    --skip-walg-check)
      SKIP_WALG_CHECK=1
      shift
      ;;
    --env-file)
      if [[ $# -lt 2 ]]; then
        echo "ERROR: --env-file requires a path argument." >&2
        exit 2
      fi
      ENV_FILE="$2"
      shift 2
      ;;
    -h|--help)
      echo "Usage: $0 [--dry-run] [--skip-build] [--skip-ntp] [--skip-walg-check] [--env-file <path>]"
      exit 0
      ;;
    *)
      echo "ERROR: Unknown argument: $1" >&2
      exit 2
      ;;
  esac
done

log_info() {
  if [[ "$DRY_RUN" -eq 1 ]]; then
    echo "[DRY-RUN] $*"
  else
    echo "[deploy] $*"
  fi
}

load_env_file() {
  local env_file="$1"
  local line key value
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    if [[ -z "${line//[[:space:]]/}" || "$line" =~ ^[[:space:]]*# ]]; then
      continue
    fi
    if [[ "$line" != *"="* ]]; then
      continue
    fi
    key="${line%%=*}"
    key="${key#"${key%%[![:space:]]*}"}"
    key="${key%"${key##*[![:space:]]}"}"
    if [[ ! "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]]; then
      echo "ERROR: Invalid env key syntax in $env_file" >&2
      exit 1
    fi
    value="${line#*=}"
    value="${value#"${value%%[![:space:]]*}"}"
    value="${value%"${value##*[![:space:]]}"}"
    if [[ ( "$value" == '"'*'"' ) || ( "$value" == "'"*"'" ) ]]; then
      value="${value:1:${#value}-2}"
    fi
    export "${key}=${value}"
  done < "$env_file"
}

if [[ ! -f "$ENV_FILE" ]]; then
  echo "ERROR: Env file not found: $ENV_FILE" >&2
  exit 1
fi
load_env_file "$ENV_FILE"

API_IMAGE="${DENTE_API_IMAGE:-dente-api:rf-prod}"
WEB_IMAGE="${DENTE_WEB_IMAGE:-dente-web:rf-prod}"
PREV_API_TAG="${PREV_API_TAG:-dente-api:rf-prod-prev}"
PREV_WEB_TAG="${PREV_WEB_TAG:-dente-web:rf-prod-prev}"
PG_CONTAINER="${PG_CONTAINER:-dente-rf-pg18-tenant}"
WALG_CONTAINER="${WALG_CONTAINER:-dente-rf-wal-g}"
API_1_CONTAINER="${API_1_CONTAINER:-dente-rf-api-1}"
WEB_CONTAINER="${WEB_CONTAINER:-dente-rf-web}"

HAVE_PREV_API=0
HAVE_PREV_WEB=0
API_1_TOUCHED=0
API_2_TOUCHED=0
WEB_TOUCHED=0
MIGRATIONS_APPLIED=0

MIGRATE_DB_URL=""

validate_direct_db_url() {
  local direct_url="${DATABASE_DIRECT_URL:-}"
  local migrate_url="${DATABASE_MIGRATE_URL:-}"
  if [[ -z "$direct_url" ]]; then
    echo "ERROR: DATABASE_DIRECT_URL is required for expand-only migrations (must bypass PgBouncer :6432)." >&2
    exit 1
  fi
  if [[ "$direct_url" == *":6432"* || "$direct_url" == *"pgbouncer"* ]]; then
    echo "ERROR: DATABASE_DIRECT_URL must point directly to PostgreSQL 18 (:5432), not PgBouncer (:6432)." >&2
    exit 1
  fi
  if [[ -n "$migrate_url" ]]; then
    if [[ "$migrate_url" == *":6432"* || "$migrate_url" == *"pgbouncer"* ]]; then
      echo "ERROR: DATABASE_MIGRATE_URL must point directly to PostgreSQL 18 (:5432), not PgBouncer (:6432)." >&2
      exit 1
    fi
    if [[ "$migrate_url" == "$direct_url" ]]; then
      log_info "WARNING: DATABASE_MIGRATE_URL equals DATABASE_DIRECT_URL (safe only in dev; production must use a dedicated schema-owner role for migrations)."
    fi
    MIGRATE_DB_URL="$migrate_url"
  else
    log_info "WARNING: DATABASE_MIGRATE_URL is not set; falling back to DATABASE_DIRECT_URL (dev compatibility only — configure a separate schema-owner DATABASE_MIGRATE_URL in production)."
    MIGRATE_DB_URL="$direct_url"
  fi
}

check_wal_freshness() {
  if [[ "$SKIP_WALG_CHECK" -eq 1 ]]; then
    log_info "WARNING: --skip-walg-check enabled; skipping WAL-G freshness gate."
    return 0
  fi
  if [[ "$DRY_RUN" -eq 1 ]]; then
    log_info "Would verify WAL push marker (< ${WALG_PUSH_MAX_AGE_SECONDS}s) in $PG_CONTAINER and /tmp/walg-heartbeat.json (< ${WALG_HEARTBEAT_MAX_AGE_SECONDS}s) in $WALG_CONTAINER."
    return 0
  fi

  log_info "Checking WAL archiving freshness in $PG_CONTAINER (< ${WALG_PUSH_MAX_AGE_SECONDS}s)..."
  if ! docker exec "$PG_CONTAINER" sh -c '
    max_age="$1"
    if [ -f /tmp/walg-last-successful-push ]; then
      ts=$(cat /tmp/walg-last-successful-push)
      now=$(date -u +%s)
      case "$ts" in
        ""|*[!0-9]*) echo "walg-last-successful-push is non-numeric" >&2; exit 1 ;;
      esac
      age=$((now - ts))
      if [ "$age" -lt 0 ] || [ "$age" -ge "$max_age" ]; then
        echo "walg-last-successful-push is stale (${age}s >= ${max_age}s)" >&2
        exit 1
      fi
    else
      echo "INFO: /tmp/walg-last-successful-push absent (idle DB)." >&2
    fi
  ' -- "$WALG_PUSH_MAX_AGE_SECONDS"; then
    echo "ERROR: WAL push freshness gate failed on $PG_CONTAINER; aborting deploy before migrations." >&2
    exit 1
  fi

  log_info "Checking WAL-G sidecar heartbeat in $WALG_CONTAINER (< ${WALG_HEARTBEAT_MAX_AGE_SECONDS}s)..."
  if ! docker exec "$WALG_CONTAINER" sh -c '
    max_age="$1"
    hb=/tmp/walg-heartbeat.json
    [ -f "$hb" ] || { echo "walg-heartbeat.json missing" >&2; exit 1; }
    grep -q "\"status\":\"ok\"" "$hb" || { echo "walg-heartbeat.json status is not ok" >&2; exit 1; }
    ts=$(grep -o "\"timestampEpoch\":[0-9]*" "$hb" | head -n 1 | cut -d: -f2)
    case "$ts" in
      ""|*[!0-9]*) echo "walg-heartbeat.json timestampEpoch missing" >&2; exit 1 ;;
    esac
    now=$(date -u +%s)
    age=$((now - ts))
    if [ "$age" -lt 0 ] || [ "$age" -ge "$max_age" ]; then
      echo "walg-heartbeat.json is stale (${age}s >= ${max_age}s)" >&2
      exit 1
    fi
  ' -- "$WALG_HEARTBEAT_MAX_AGE_SECONDS"; then
    echo "ERROR: WAL-G sidecar heartbeat gate failed on $WALG_CONTAINER; aborting deploy before migrations." >&2
    exit 1
  fi
}

save_prev_image_tag() {
  local container_name="$1"
  local current_image="$2"
  local prev_tag="$3"
  local out_var="$4"

  if [[ "$DRY_RUN" -eq 1 ]]; then
    log_info "Would snapshot $container_name (fallback $current_image) -> $prev_tag."
    printf -v "$out_var" '%d' 1
    return 0
  fi

  local running_img_id=""
  if running_img_id="$(docker inspect --format '{{.Image}}' "$container_name" 2>/dev/null)" && [[ -n "$running_img_id" ]]; then
    docker tag "$running_img_id" "$prev_tag"
    printf -v "$out_var" '%d' 1
    log_info "Saved rollback tag $prev_tag from running container $container_name ($running_img_id)."
    return 0
  fi

  if docker image inspect "$current_image" >/dev/null 2>&1; then
    docker tag "$current_image" "$prev_tag"
    printf -v "$out_var" '%d' 1
    log_info "Saved rollback tag $prev_tag from image $current_image."
    return 0
  fi

  log_info "INFO: No previous image found for $current_image; rollback for this service will be unavailable."
}

archive_web_assets_for_retention() {
  # Keep hashed Vite /assets/* chunks from the previous build for 7 days so open
  # clinic tabs do not hit ChunkLoadError during rolling deploys (ROT-UPD-003).
  if [[ -z "${WEB_ASSETS_ARCHIVE_DIR:-}" ]]; then
    log_info "NOTE: Set WEB_ASSETS_ARCHIVE_DIR (mounted at /srv/dente-web-assets/assets:ro) to preserve old /assets/* chunks for ${WEB_ASSETS_RETAIN_DAYS} days."
    return 0
  fi
  if [[ "$DRY_RUN" -eq 1 ]]; then
    log_info "Would copy previous /usr/share/nginx/html/assets/* from $WEB_CONTAINER into $WEB_ASSETS_ARCHIVE_DIR and prune files older than ${WEB_ASSETS_RETAIN_DAYS} days."
    return 0
  fi
  mkdir -p "$WEB_ASSETS_ARCHIVE_DIR"
  if docker inspect --format '{{.State.Running}}' "$WEB_CONTAINER" >/dev/null 2>&1; then
    if ! docker cp "${WEB_CONTAINER}:/usr/share/nginx/html/assets/." "$WEB_ASSETS_ARCHIVE_DIR/"; then
      log_info "WARNING: Failed to archive previous web /assets/* chunks from $WEB_CONTAINER into $WEB_ASSETS_ARCHIVE_DIR."
    fi
  fi
  if ! find "$WEB_ASSETS_ARCHIVE_DIR" -type f -mtime "+${WEB_ASSETS_RETAIN_DAYS}" -delete; then
    log_info "WARNING: Failed to prune web /assets/* chunks older than ${WEB_ASSETS_RETAIN_DAYS} days in $WEB_ASSETS_ARCHIVE_DIR."
  fi
  log_info "Archived previous web /assets/* in $WEB_ASSETS_ARCHIVE_DIR (retention ${WEB_ASSETS_RETAIN_DAYS} days)."
}

wait_for_ready() {
  local service="$1"
  local ready_url="$2"
  local timeout_sec="$3"
  local probe_kind="$4"

  if [[ "$DRY_RUN" -eq 1 ]]; then
    log_info "Would wait up to ${timeout_sec}s for $service readiness (${ready_url:-container-local})."
    return 0
  fi

  local deadline=$(( $(date -u +%s) + timeout_sec ))
  local http_code=""
  while true; do
    if [[ -n "$ready_url" ]]; then
      http_code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 5 "$ready_url" 2>/dev/null || echo "000")"
      if [[ "$http_code" == "200" ]]; then
        log_info "$service is READY (HTTP 200 at $ready_url)."
        return 0
      fi
      log_info "$service not ready yet (HTTP $http_code at $ready_url)."
    elif [[ "$probe_kind" == "api" ]]; then
      if docker compose -f "$COMPOSE_FILE" exec -T "$service" node -e "fetch('http://127.0.0.1:4100/api/health/ready').then(r=>process.exit(r.status===200?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1; then
        log_info "$service is READY (HTTP 200 /api/health/ready)."
        return 0
      fi
      log_info "$service not ready yet (/api/health/ready)."
    else
      if docker compose -f "$COMPOSE_FILE" exec -T "$service" wget -qO- http://127.0.0.1:80/ >/dev/null 2>&1; then
        log_info "$service is READY (HTTP 200 /)."
        return 0
      fi
      log_info "$service not ready yet (/)."
    fi

    if [[ "$(date -u +%s)" -ge "$deadline" ]]; then
      echo "ERROR: Timed out after ${timeout_sec}s waiting for $service readiness (last status: ${http_code:-failed})." >&2
      return 1
    fi
    sleep "$READY_POLL_INTERVAL_SECONDS"
  done
}

rollback() {
  set +e
  echo "WARNING: Deployment failed; executing rollback()..." >&2

  if [[ "$API_1_TOUCHED" -eq 1 || "$API_2_TOUCHED" -eq 1 ]]; then
    if [[ "$HAVE_PREV_API" -eq 1 ]]; then
      docker tag "$PREV_API_TAG" "$API_IMAGE"
      if [[ "$API_1_TOUCHED" -eq 1 ]]; then
        docker compose -f "$COMPOSE_FILE" up -d --no-build --no-deps dente-api-1
      fi
      if [[ "$API_2_TOUCHED" -eq 1 ]]; then
        docker compose -f "$COMPOSE_FILE" up -d --no-build --no-deps dente-api-2
      fi
      echo "Rollback restored API image from $PREV_API_TAG (api-1=$API_1_TOUCHED, api-2=$API_2_TOUCHED)." >&2
    else
      echo "ERROR: No previous API tag ($PREV_API_TAG) available for rollback." >&2
    fi
  fi

  if [[ "$WEB_TOUCHED" -eq 1 ]]; then
    if [[ "$HAVE_PREV_WEB" -eq 1 ]]; then
      docker tag "$PREV_WEB_TAG" "$WEB_IMAGE"
      docker compose -f "$COMPOSE_FILE" up -d --no-build --no-deps dente-web
      echo "Rollback restored web image from $PREV_WEB_TAG." >&2
    else
      echo "ERROR: No previous web tag ($PREV_WEB_TAG) available for rollback." >&2
    fi
  fi

  if [[ "$MIGRATIONS_APPLIED" -eq 1 ]]; then
    echo "NOTE: Expand-only DB migrations were already applied via DATABASE_DIRECT_URL and stay backward-compatible with $PREV_API_TAG." >&2
  fi
}

validate_ca_bundle_mount() {
  local default_ca_path="/etc/dente/certs/russian-trusted-ca-bundle.pem"
  local ca_path="${RU_TRUSTED_CA_BUNDLE_PATH:-$default_ca_path}"
  local explicit_ca="${RU_TRUSTED_CA_BUNDLE_PATH:-}"
  local extra_ca="${NODE_EXTRA_CA_CERTS:-}"

  if [[ -n "$explicit_ca" || -n "$extra_ca" ]]; then
    if [[ "$DRY_RUN" -eq 1 ]]; then
      log_info "Would verify CA bundle mount file exists and is not a directory: $ca_path"
      return 0
    fi
    if [[ -d "$ca_path" ]]; then
      echo "ERROR: RU_TRUSTED_CA_BUNDLE_PATH ($ca_path) is a directory, not a PEM file. Remove the empty directory created by Docker and place a valid public CA bundle file." >&2
      exit 1
    fi
    if [[ ! -f "$ca_path" ]]; then
      echo "ERROR: RU_TRUSTED_CA_BUNDLE_PATH ($ca_path) does not exist. Refusing to deploy so Docker will not create an empty directory bind-mount." >&2
      exit 1
    fi
  elif [[ "$DRY_RUN" -eq 0 && -d "$ca_path" ]]; then
    echo "ERROR: Default CA bundle path ($ca_path) is a directory, not a PEM file." >&2
    exit 1
  elif [[ "$DRY_RUN" -eq 0 && ! -f "$ca_path" ]]; then
    log_info "WARNING: Default CA bundle file ($ca_path) is absent; docker compose bind mount sets create_host_path=false and will refuse to start until provisioned."
  fi
}

# 1. Pre-flight env validation + direct DB URL & CA bundle invariants
preflight_args=(--env-file "$ENV_FILE" --profile "${PREFLIGHT_PROFILE:-rf_phi}")
if [[ "$SKIP_NTP" -eq 1 ]]; then
  preflight_args+=(--skip-ntp)
fi
log_info "Running preflight-env-check.mjs (profile=${PREFLIGHT_PROFILE:-rf_phi})..."
node "$PREFLIGHT_SCRIPT" "${preflight_args[@]}"
validate_direct_db_url
validate_ca_bundle_mount

# 2. WAL-G backup freshness gate
check_wal_freshness

# 3. Save rollback tags
save_prev_image_tag "$API_1_CONTAINER" "$API_IMAGE" "$PREV_API_TAG" HAVE_PREV_API
save_prev_image_tag "$WEB_CONTAINER" "$WEB_IMAGE" "$PREV_WEB_TAG" HAVE_PREV_WEB

# 4. Build (unless --skip-build)
if [[ "$SKIP_BUILD" -eq 0 ]]; then
  if [[ "$DRY_RUN" -eq 1 ]]; then
    log_info "Would run: docker compose -f $COMPOSE_FILE build dente-api-1 dente-web"
  else
    log_info "Building dente-api-1 and dente-web..."
    docker compose -f "$COMPOSE_FILE" build dente-api-1 dente-web
  fi
else
  log_info "Skipping docker compose build (--skip-build)."
fi

# 5. Expand-only migrations over DATABASE_MIGRATE_URL (fallback DATABASE_DIRECT_URL in dev only, never PgBouncer :6432!)
if [[ "$DRY_RUN" -eq 1 ]]; then
  if [[ -n "${DATABASE_MIGRATE_URL:-}" ]]; then
    log_info "Would run expand-only migrations via DATABASE_MIGRATE_URL (direct PG18, bypassing PgBouncer): docker compose -f $COMPOSE_FILE run --rm --no-deps -e DATABASE_URL=\$DATABASE_MIGRATE_URL -e DATABASE_DIRECT_URL=\$DATABASE_MIGRATE_URL dente-api-1 node dist/scripts/migrate.js"
  else
    log_info "Would run expand-only migrations via DATABASE_DIRECT_URL fallback (set DATABASE_MIGRATE_URL in prod): docker compose -f $COMPOSE_FILE run --rm --no-deps -e DATABASE_URL=\$DATABASE_DIRECT_URL -e DATABASE_DIRECT_URL=\$DATABASE_DIRECT_URL dente-api-1 node dist/scripts/migrate.js"
  fi
else
  log_info "Applying expand-only migrations via ${DATABASE_MIGRATE_URL:+DATABASE_MIGRATE_URL}${DATABASE_MIGRATE_URL:-DATABASE_DIRECT_URL (fallback)}..."
  if ! docker compose -f "$COMPOSE_FILE" run --rm --no-deps \
    -e "DATABASE_URL=$MIGRATE_DB_URL" \
    -e "DATABASE_DIRECT_URL=$MIGRATE_DB_URL" \
    dente-api-1 node dist/scripts/migrate.js; then
    echo "ERROR: Expand-only migration failed; live replicas were NOT modified." >&2
    exit 1
  fi
  MIGRATIONS_APPLIED=1
fi

# 6. Rolling update replica 1 (must pass /api/health/ready == 200 before touching replica 2!)
if [[ "$DRY_RUN" -eq 1 ]]; then
  log_info "Would run: docker compose -f $COMPOSE_FILE up -d --no-build --no-deps dente-api-1"
else
  log_info "Rolling dente-api-1..."
  API_1_TOUCHED=1
  if ! docker compose -f "$COMPOSE_FILE" up -d --no-build --no-deps dente-api-1; then
    rollback
    exit 1
  fi
fi
if ! wait_for_ready "dente-api-1" "${API_1_READY_URL:-}" "$READY_TIMEOUT_SECONDS" "api"; then
  rollback
  exit 1
fi

# 7. Rolling update replica 2
if [[ "$DRY_RUN" -eq 1 ]]; then
  log_info "Would run: docker compose -f $COMPOSE_FILE up -d --no-build --no-deps dente-api-2"
else
  log_info "Rolling dente-api-2..."
  API_2_TOUCHED=1
  if ! docker compose -f "$COMPOSE_FILE" up -d --no-build --no-deps dente-api-2; then
    rollback
    exit 1
  fi
fi
if ! wait_for_ready "dente-api-2" "${API_2_READY_URL:-}" "$READY_TIMEOUT_SECONDS" "api"; then
  rollback
  exit 1
fi

# 8. Archive previous web /assets/* chunks (7-day retention) and roll dente-web
archive_web_assets_for_retention
if [[ "$DRY_RUN" -eq 1 ]]; then
  log_info "Would run: docker compose -f $COMPOSE_FILE up -d --no-build --no-deps dente-web"
else
  log_info "Rolling dente-web..."
  WEB_TOUCHED=1
  if ! docker compose -f "$COMPOSE_FILE" up -d --no-build --no-deps dente-web; then
    rollback
    exit 1
  fi
fi
if ! wait_for_ready "dente-web" "${WEB_READY_URL:-}" "$READY_TIMEOUT_SECONDS" "web"; then
  rollback
  exit 1
fi

log_info "RF production rolling deploy completed cleanly (dente-api-1, dente-api-2, dente-web)."
