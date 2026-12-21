#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# DMGW PostgreSQL Restore Script (destructive — prompts for confirmation)
# Usage:
#   ./deploy/scripts/restore-db.sh <backup-file.dump> [--env-file .env.prod] [--yes]
# =============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
COMPOSE_FILE="${ROOT_DIR}/docker-compose.prod.yml"
ENV_FILE="${ROOT_DIR}/.env.prod"
AUTO_YES=0
DUMP_FILE=""

while [[ $# -gt 0 ]]; do
  case "$1" in
    --env-file)
      ENV_FILE="$2"
      shift 2
      ;;
    --yes)
      AUTO_YES=1
      shift
      ;;
    -h|--help)
      echo "Usage: $0 <backup-file.dump> [--env-file PATH] [--yes]"
      exit 0
      ;;
    *)
      if [[ -z "${DUMP_FILE}" ]]; then
        DUMP_FILE="$1"
        shift
      else
        echo "[ERROR] Unexpected argument: $1" >&2
        exit 1
      fi
      ;;
  esac
done

if [[ -z "${DUMP_FILE}" || ! -f "${DUMP_FILE}" ]]; then
  echo "[ERROR] Valid dump file is required. Usage: $0 <backup-file.dump> [--env-file PATH]" >&2
  exit 1
fi

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "[ERROR] Env file not found: ${ENV_FILE}" >&2
  exit 1
fi

if [[ -f "${DUMP_FILE}.sha256" ]]; then
  echo "[restore-db] Verifying SHA-256 checksum..."
  (cd "$(dirname "${DUMP_FILE}")" && sha256sum -c "$(basename "${DUMP_FILE}.sha256")")
fi

# shellcheck disable=SC1090
set -a
source "${ENV_FILE}"
set +a

PG_USER="${POSTGRES_USER:-dmgw}"
PG_DB="${POSTGRES_DB:-dmgw}"

if [[ "${AUTO_YES}" -ne 1 ]]; then
  echo "WARNING: This will STOP api/worker and OVERWRITE PostgreSQL database '${PG_DB}' from:"
  echo "  ${DUMP_FILE}"
  read -r -p "Type 'RESTORE' to continue: " CONFIRM
  if [[ "${CONFIRM}" != "RESTORE" ]]; then
    echo "[restore-db] Cancelled."
    exit 1
  fi
fi

COMPOSE=(docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}")

echo "[1/4] Stopping api and worker to release DB connections..."
"${COMPOSE[@]}" stop api worker

echo "[2/4] Terminating remaining client sessions on '${PG_DB}'..."
"${COMPOSE[@]}" exec -T postgres psql -U "${PG_USER}" -d postgres -v ON_ERROR_STOP=1 -c \
  "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${PG_DB}' AND pid <> pg_backend_pid();"

echo "[3/4] Restoring dump into '${PG_DB}'..."
"${COMPOSE[@]}" exec -T postgres pg_restore -U "${PG_USER}" -d "${PG_DB}" \
  --clean --if-exists --no-owner --no-privileges --exit-on-error < "${DUMP_FILE}"

echo "[4/4] Starting api and worker..."
"${COMPOSE[@]}" start api worker
"${COMPOSE[@]}" ps api worker
echo "[restore-db] Restore completed successfully."
