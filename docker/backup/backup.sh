#!/usr/bin/env bash
set -euo pipefail

log() {
  echo "[$(date '+%Y-%m-%d %H:%M:%S %Z')] [backup] $*"
}

require_env() {
  local name="$1"
  if [ -z "${!name:-}" ]; then
    log "ERROR: Missing required environment variable: ${name}" >&2
    exit 1
  fi
}

require_env POSTGRES_HOST
require_env POSTGRES_USER
require_env POSTGRES_PASSWORD
require_env POSTGRES_DB
require_env R2_ACCOUNT_ID
require_env R2_ACCESS_KEY_ID
require_env R2_SECRET_ACCESS_KEY
require_env R2_BUCKET_NAME

RETENTION_COUNT="${BACKUP_RETENTION_DAYS:-14}"
BACKUP_PREFIX="${BACKUP_R2_PREFIX:-backups/postgres}"
R2_ENDPOINT="https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com"

export PGPASSWORD="${POSTGRES_PASSWORD}"
export AWS_ACCESS_KEY_ID="${R2_ACCESS_KEY_ID}"
export AWS_SECRET_ACCESS_KEY="${R2_SECRET_ACCESS_KEY}"
export AWS_DEFAULT_REGION="auto"

TIMESTAMP="$(date '+%Y%m%d_%H%M%S')"
FILENAME="${POSTGRES_DB}_${TIMESTAMP}.sql.gz"
TMP_FILE="/tmp/${FILENAME}"

cleanup() {
  rm -f "${TMP_FILE}"
}
trap cleanup EXIT

log "Starting PostgreSQL dump for database '${POSTGRES_DB}'..."
pg_dump \
  --host="${POSTGRES_HOST}" \
  --port="${POSTGRES_PORT:-5432}" \
  --username="${POSTGRES_USER}" \
  --dbname="${POSTGRES_DB}" \
  --no-owner \
  --no-privileges \
  --format=plain \
  | gzip -9 > "${TMP_FILE}"

if [ ! -s "${TMP_FILE}" ]; then
  log "ERROR: Backup archive is empty!" >&2
  exit 1
fi

ARCHIVE_SIZE="$(wc -c < "${TMP_FILE}")"
log "Dump complete (${ARCHIVE_SIZE} bytes). Uploading to R2 s3://${R2_BUCKET_NAME}/${BACKUP_PREFIX}/${FILENAME}..."

aws s3 cp "${TMP_FILE}" "s3://${R2_BUCKET_NAME}/${BACKUP_PREFIX}/${FILENAME}" \
  --endpoint-url "${R2_ENDPOINT}" \
  --only-show-errors

log "Upload succeeded. Enforcing retention policy (keep latest ${RETENTION_COUNT} backups)..."

ALL_BACKUPS="$(aws s3 ls "s3://${R2_BUCKET_NAME}/${BACKUP_PREFIX}/" \
  --endpoint-url "${R2_ENDPOINT}" \
  | awk '{print $4}' \
  | grep -E '\.sql\.gz$' \
  | sort || true)"

TOTAL_COUNT="$(printf '%s\n' "${ALL_BACKUPS}" | sed '/^$/d' | wc -l)"
if [ "${TOTAL_COUNT}" -gt "${RETENTION_COUNT}" ]; then
  DELETE_COUNT=$((TOTAL_COUNT - RETENTION_COUNT))
  log "Pruning ${DELETE_COUNT} old backup(s)..."
  printf '%s\n' "${ALL_BACKUPS}" | sed '/^$/d' | head -n "${DELETE_COUNT}" | while IFS= read -r OLD_KEY; do
    if [ -n "${OLD_KEY}" ]; then
      log "Deleting old backup: ${BACKUP_PREFIX}/${OLD_KEY}"
      aws s3 rm "s3://${R2_BUCKET_NAME}/${BACKUP_PREFIX}/${OLD_KEY}" \
        --endpoint-url "${R2_ENDPOINT}" \
        --only-show-errors
    fi
  done
fi

log "Backup job finished successfully."
