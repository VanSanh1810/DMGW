#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# DMGW PostgreSQL Backup Script (pg_dump custom format + retention rotation)
# Usage:
#   ./deploy/scripts/backup-db.sh [--env-file .env.prod] [--backup-dir /var/backups/dmgw/postgres] [--retention-days 14]
# =============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
COMPOSE_FILE="${ROOT_DIR}/docker-compose.prod.yml"
ENV_FILE="${ROOT_DIR}/.env.prod"
BACKUP_DIR="/var/backups/dmgw/postgres"
RETENTION_DAYS=14

while [[ $# -gt 0 ]]; do
  case "$1" in
    --env-file)
      ENV_FILE="$2"
      shift 2
      ;;
    --backup-dir)
      BACKUP_DIR="$2"
      shift 2
      ;;
    --retention-days)
      RETENTION_DAYS="$2"
      shift 2
      ;;
    -h|--help)
      echo "Usage: $0 [--env-file PATH] [--backup-dir DIR] [--retention-days N]"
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
  exit 1
fi

# shellcheck disable=SC1090
set -a
source "${ENV_FILE}"
set +a

PG_USER="${POSTGRES_USER:-dmgw}"
PG_DB="${POSTGRES_DB:-dmgw}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "${BACKUP_DIR}"
TARGET_FILE="${BACKUP_DIR}/dmgw_${PG_DB}_${TIMESTAMP}.dump"
TMP_FILE="${TARGET_FILE}.tmp"

echo "[backup-db] Dumping PostgreSQL database '${PG_DB}' to ${TARGET_FILE}..."
docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" exec -T postgres \
  pg_dump -U "${PG_USER}" -d "${PG_DB}" -Fc --no-owner --no-privileges > "${TMP_FILE}"

if [[ ! -s "${TMP_FILE}" ]]; then
  rm -f "${TMP_FILE}"
  echo "[ERROR] Backup file is empty (0 bytes)." >&2
  exit 1
fi

mv "${TMP_FILE}" "${TARGET_FILE}"
chmod 600 "${TARGET_FILE}"
sha256sum "${TARGET_FILE}" > "${TARGET_FILE}.sha256"
chmod 600 "${TARGET_FILE}.sha256"

FILE_SIZE="$(wc -c < "${TARGET_FILE}")"
echo "[backup-db] Created ${TARGET_FILE} (${FILE_SIZE} bytes)."

echo "[backup-db] Pruning backups older than ${RETENTION_DAYS} days..."
find "${BACKUP_DIR}" -maxdepth 1 -type f \( -name 'dmgw_*.dump' -o -name 'dmgw_*.dump.sha256' \) -mtime +"${RETENTION_DAYS}" -delete
echo "[backup-db] Done."
