#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<EOF
Usage:
  restore.sh <backup-filename.sql.gz> [--confirm]
  restore.sh --list

Examples:
  # List available backups on Cloudflare R2
  docker compose exec backup /usr/local/bin/restore.sh --list

  # Restore a specific backup into PostgreSQL (DESTRUCTIVE: overwrites current DB)
  docker compose exec backup /usr/local/bin/restore.sh webchambai_20261201_030000.sql.gz --confirm
EOF
}

if [ "${1:-}" = "" ] || [ "${1:-}" = "-h" ] || [ "${1:-}" = "--help" ]; then
  usage
  exit 0
fi

R2_ENDPOINT="https://${R2_ACCOUNT_ID:?Missing R2_ACCOUNT_ID}.r2.cloudflarestorage.com"
BACKUP_PREFIX="${BACKUP_R2_PREFIX:-backups/postgres}"

export PGPASSWORD="${POSTGRES_PASSWORD:?Missing POSTGRES_PASSWORD}"
export AWS_ACCESS_KEY_ID="${R2_ACCESS_KEY_ID:?Missing R2_ACCESS_KEY_ID}"
export AWS_SECRET_ACCESS_KEY="${R2_SECRET_ACCESS_KEY:?Missing R2_SECRET_ACCESS_KEY}"
export AWS_DEFAULT_REGION="auto"

if [ "$1" = "--list" ]; then
  aws s3 ls "s3://${R2_BUCKET_NAME:?Missing R2_BUCKET_NAME}/${BACKUP_PREFIX}/" \
    --endpoint-url "${R2_ENDPOINT}"
  exit 0
fi

FILENAME="$1"
CONFIRM="${2:-}"
TMP_FILE="/tmp/restore_${FILENAME}"

cleanup() {
  rm -f "${TMP_FILE}"
}
trap cleanup EXIT

echo "[restore] Downloading s3://${R2_BUCKET_NAME:?Missing R2_BUCKET_NAME}/${BACKUP_PREFIX}/${FILENAME}..."
aws s3 cp "s3://${R2_BUCKET_NAME}/${BACKUP_PREFIX}/${FILENAME}" "${TMP_FILE}" \
  --endpoint-url "${R2_ENDPOINT}"

echo "[restore] Verifying gzip integrity..."
gzip -t "${TMP_FILE}"

if [ "${CONFIRM}" != "--confirm" ]; then
  echo "[restore] Integrity OK. Pass --confirm to execute destructive restore into '${POSTGRES_DB:?Missing POSTGRES_DB}'."
  exit 0
fi

echo "[restore] Restoring into PostgreSQL host=${POSTGRES_HOST:?Missing POSTGRES_HOST} db=${POSTGRES_DB}..."
psql \
  --host="${POSTGRES_HOST}" \
  --port="${POSTGRES_PORT:-5432}" \
  --username="${POSTGRES_USER:?Missing POSTGRES_USER}" \
  --dbname="${POSTGRES_DB}" \
  -v ON_ERROR_STOP=1 \
  -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"

gunzip -c "${TMP_FILE}" | psql \
  --host="${POSTGRES_HOST}" \
  --port="${POSTGRES_PORT:-5432}" \
  --username="${POSTGRES_USER}" \
  --dbname="${POSTGRES_DB}" \
  -v ON_ERROR_STOP=1

echo "[restore] Database restore completed successfully."
