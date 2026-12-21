#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# DMGW Production Bring-Up Script (Ubuntu Host)
# Usage:
#   ./deploy/scripts/prod-up.sh [--env-file .env.prod] [--build] [--seed]
# =============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
COMPOSE_FILE="${ROOT_DIR}/docker-compose.prod.yml"
ENV_FILE="${ROOT_DIR}/.env.prod"
DO_BUILD=0
DO_SEED=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --env-file)
      ENV_FILE="$2"
      shift 2
      ;;
    --build)
      DO_BUILD=1
      shift
      ;;
    --seed)
      DO_SEED=1
      shift
      ;;
    -h|--help)
      echo "Usage: $0 [--env-file PATH] [--build] [--seed]"
      exit 0
      ;;
    *)
      echo "[ERROR] Unknown argument: $1" >&2
      exit 1
      ;;
  esac
done

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "[ERROR] Env file not found: ${ENV_FILE}" >&2
  echo "Copy .env.prod.example to .env.prod and fill all required secrets first." >&2
  exit 1
fi

# shellcheck disable=SC1090
set -a
source "${ENV_FILE}"
set +a

SANDBOX_IMAGE="${SANDBOX_DEFAULT_IMAGE_TAG:-dmgw-py-runtime:1.0.0}"
WORK_DIR="${SANDBOX_WORK_DIR:-/var/lib/dmgw/sandbox-work}"
NGINX_CONF="${NGINX_CONF_PATH:-./deploy/nginx/nginx.prod.conf}"
CERTS_DIR="${NGINX_CERTS_DIR:-./deploy/nginx/certs}"

echo "[1/6] Validating prerequisites..."
if ! docker image inspect "${SANDBOX_IMAGE}" >/dev/null 2>&1; then
  echo "[ERROR] Sandbox image '${SANDBOX_IMAGE}' not found locally." >&2
  echo "Build it first: docker build -t ${SANDBOX_IMAGE} ${ROOT_DIR}/runtime/python-sandbox" >&2
  exit 1
fi

if [[ ! -d "${WORK_DIR}" ]]; then
  echo "[ERROR] Sandbox work dir '${WORK_DIR}' does not exist." >&2
  echo "Create it on Ubuntu host: sudo mkdir -p ${WORK_DIR} && sudo chown 10001:10001 ${WORK_DIR} && sudo chmod 750 ${WORK_DIR}" >&2
  exit 1
fi

if [[ "${NGINX_CONF}" == *"nginx.prod.conf"* ]]; then
  RESOLVED_CERTS="${CERTS_DIR}"
  [[ "${RESOLVED_CERTS}" != /* ]] && RESOLVED_CERTS="${ROOT_DIR}/${RESOLVED_CERTS#./}"
  if [[ ! -f "${RESOLVED_CERTS}/server.crt" || ! -f "${RESOLVED_CERTS}/server.key" ]]; then
    echo "[ERROR] TLS cert/key missing in ${RESOLVED_CERTS} (expected server.crt & server.key)." >&2
    echo "Provide CA certs or run: ./deploy/scripts/generate-self-signed-tls.sh" >&2
    exit 1
  fi
fi

COMPOSE=(docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}")

echo "[2/6] Validating docker-compose.prod.yml..."
"${COMPOSE[@]}" config -q

if [[ "${DO_BUILD}" -eq 1 ]]; then
  echo "[3/6] Building backend and web images sequentially..."
  "${COMPOSE[@]}" build api
  "${COMPOSE[@]}" build web
else
  echo "[3/6] Skipping image build (pass --build to rebuild locally)."
fi

echo "[4/6] Starting stateful infrastructure and running migrations..."
"${COMPOSE[@]}" up -d --wait postgres redis minio docker-socket-proxy
"${COMPOSE[@]}" up --abort-on-container-exit --exit-code-from minio-init minio-init
"${COMPOSE[@]}" up --abort-on-container-exit --exit-code-from migrate migrate

if [[ "${DO_SEED}" -eq 1 ]]; then
  echo "[4b] Running idempotent bootstrap seed..."
  "${COMPOSE[@]}" --profile seed run --rm seed
fi

echo "[5/6] Starting application services (api, worker, web, nginx)..."
"${COMPOSE[@]}" up -d --wait api worker web nginx

echo "[6/6] Deployment status:"
"${COMPOSE[@]}" ps
echo "[OK] DMGW production stack is up and healthy."
