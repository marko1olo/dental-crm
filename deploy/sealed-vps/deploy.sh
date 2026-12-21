#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

if [[ ! -f .env ]]; then
  echo "ERROR: .env file not found in $SCRIPT_DIR. Copy .env.example and populate secrets." >&2
  exit 1
fi

load_env_file() {
  local env_file="$1"
  local line key value
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    # Skip blanks and comments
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

load_env_file .env

required_vars=(
  "GATEWAY_DOMAIN"
  "ACME_EMAIL"
  "DENTE_CONTROL_PLANE_ADMIN_SECRET"
  "RELAY_MANIFEST_ED25519_PRIVATE_KEY"
  "RELAY_MANIFEST_ED25519_PUBLIC_KEY"
)
for var_name in "${required_vars[@]}"; do
  if [[ -z "${!var_name:-}" ]]; then
    echo "ERROR: Required env variable $var_name is empty." >&2
    exit 1
  fi
done

IMAGE_TAG="${DENTE_CLOUD_RELAY_IMAGE:-dente-cloud-relay:vps}"
PREV_IMAGE_TAG="dente-cloud-relay:vps-prev"

if docker image inspect "$IMAGE_TAG" >/dev/null 2>&1; then
  docker tag "$IMAGE_TAG" "$PREV_IMAGE_TAG"
fi

echo "Building $IMAGE_TAG ..."
docker compose build cloud-relay

rollback() {
  echo "WARNING: Deployment check failed; attempting rollback..." >&2
  if docker image inspect "$PREV_IMAGE_TAG" >/dev/null 2>&1; then
    docker tag "$PREV_IMAGE_TAG" "$IMAGE_TAG"
    docker compose up -d --no-build --wait --wait-timeout 45
    echo "Rollback completed using $PREV_IMAGE_TAG" >&2
  else
    echo "ERROR: No previous image tag ($PREV_IMAGE_TAG) available for rollback." >&2
  fi
}

echo "Starting services..."
if ! docker compose up -d --no-build --wait --wait-timeout 60; then
  rollback
  exit 1
fi

HEALTH_URL="https://${GATEWAY_DOMAIN}/health"
READY_URL="https://${GATEWAY_DOMAIN}/ready"

echo "Checking $HEALTH_URL and $READY_URL ..."
if ! curl -fsS --max-time 10 "$HEALTH_URL" >/dev/null; then
  echo "ERROR: Health check failed at $HEALTH_URL" >&2
  rollback
  exit 1
fi

if ! curl -fsS --max-time 10 "$READY_URL" >/dev/null; then
  echo "ERROR: Readiness check failed at $READY_URL" >&2
  rollback
  exit 1
fi

if command -v chronyc >/dev/null 2>&1; then
  chronyc tracking | head -n 6 || true
fi

echo "Sealed AI Gateway deployed and healthy at https://${GATEWAY_DOMAIN}"
