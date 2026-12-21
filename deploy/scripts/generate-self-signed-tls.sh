#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# Generate Self-Signed TLS Certificate for Internal VPN DMGW Deployment
# Usage:
#   ./deploy/scripts/generate-self-signed-tls.sh [COMMON_NAME_OR_HOST] [IP_SAN]
# Examples:
#   ./deploy/scripts/generate-self-signed-tls.sh dmgw.internal 10.10.20.5
# =============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
OUT_DIR="${NGINX_CERTS_DIR:-${ROOT_DIR}/deploy/nginx/certs}"
CN="${1:-dmgw.internal}"
IP_SAN="${2:-127.0.0.1}"
DAYS="${TLS_CERT_DAYS:-825}"

mkdir -p "${OUT_DIR}"

SAN_LIST="DNS:${CN},DNS:localhost,IP:${IP_SAN}"
if [[ "${IP_SAN}" != "127.0.0.1" ]]; then
  SAN_LIST="${SAN_LIST},IP:127.0.0.1"
fi

echo "[tls] Generating self-signed certificate for CN=${CN} (SAN=${SAN_LIST}, valid ${DAYS}d)..."
openssl req -x509 -nodes -newkey rsa:2048 \
  -days "${DAYS}" \
  -keyout "${OUT_DIR}/server.key" \
  -out "${OUT_DIR}/server.crt" \
  -subj "/CN=${CN}/O=DMGW Internal" \
  -addext "subjectAltName=${SAN_LIST}"

chmod 600 "${OUT_DIR}/server.key"
chmod 644 "${OUT_DIR}/server.crt"

echo "[tls] Written:"
echo "  Cert: ${OUT_DIR}/server.crt"
echo "  Key : ${OUT_DIR}/server.key"
