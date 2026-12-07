#!/bin/bash
# Daily dumps of all Bigcapital databases (bigcapital_system and every
# bigcapital_tenant_*), with retention, optional encryption and optional
# off-site upload to an S3-compatible bucket.
#
#   bigcapital-backup schedule   run forever, one backup a day at BACKUP_TIME_UTC
#   bigcapital-backup now        take one backup immediately
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/backups}"
BACKUP_TIME_UTC="${BACKUP_TIME_UTC:-07:00}"
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
MARIADB_HOST="${MARIADB_HOST:-mysql}"
: "${MARIADB_ROOT_PASSWORD:?MARIADB_ROOT_PASSWORD is required}"

CLIENT_CNF="$(mktemp)"
trap 'rm -f "$CLIENT_CNF"' EXIT
printf '[client]\nuser=root\npassword=%s\nhost=%s\n' "$MARIADB_ROOT_PASSWORD" "$MARIADB_HOST" > "$CLIENT_CNF"
chmod 600 "$CLIENT_CNF"

log() { echo "[backup $(date -u +%FT%TZ)] $*"; }

upload() {
  local file="$1"
  if [ -z "${BACKUP_S3_BUCKET:-}" ] || [ -z "${BACKUP_S3_ACCESS_KEY_ID:-}" ]; then
    return 0
  fi
  log "uploading $(basename "$file") to s3://${BACKUP_S3_BUCKET}/${BACKUP_S3_PREFIX:-bigcapital}/"
  RCLONE_CONFIG_OFFSITE_TYPE=s3 \
  RCLONE_CONFIG_OFFSITE_PROVIDER=Other \
  RCLONE_CONFIG_OFFSITE_ACCESS_KEY_ID="$BACKUP_S3_ACCESS_KEY_ID" \
  RCLONE_CONFIG_OFFSITE_SECRET_ACCESS_KEY="${BACKUP_S3_SECRET_ACCESS_KEY:-}" \
  RCLONE_CONFIG_OFFSITE_ENDPOINT="${BACKUP_S3_ENDPOINT:-}" \
  RCLONE_CONFIG_OFFSITE_REGION="${BACKUP_S3_REGION:-us-east-1}" \
    rclone copyto --s3-no-check-bucket "$file" \
      "offsite:${BACKUP_S3_BUCKET}/${BACKUP_S3_PREFIX:-bigcapital}/$(basename "$file")"
}

backup_now() {
  mkdir -p "$BACKUP_DIR"
  local ts databases file
  ts="$(date -u +%Y%m%dT%H%M%SZ)"
  databases="$(mariadb --defaults-extra-file="$CLIENT_CNF" -N -e "SHOW DATABASES LIKE 'bigcapital\_%'" | tr '\n' ' ')"
  if [ -z "${databases// /}" ]; then
    log "no bigcapital databases yet, skipping"
    return 0
  fi
  file="${BACKUP_DIR}/bigcapital-${ts}.sql.gz"
  log "dumping: ${databases}"
  # shellcheck disable=SC2086
  mariadb-dump --defaults-extra-file="$CLIENT_CNF" \
    --single-transaction --quick --routines --triggers --events \
    --databases ${databases} | gzip -9 > "${file}.partial"
  mv "${file}.partial" "$file"

  if [ -n "${BACKUP_ENCRYPTION_PASSPHRASE:-}" ]; then
    openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt \
      -pass env:BACKUP_ENCRYPTION_PASSPHRASE -in "$file" -out "${file}.enc"
    rm -f "$file"
    file="${file}.enc"
  fi
  chmod 600 "$file"
  log "wrote $(basename "$file") ($(du -h "$file" | cut -f1))"

  upload "$file" || log "WARNING: off-site upload failed; the local copy is kept"

  find "$BACKUP_DIR" -maxdepth 1 -name 'bigcapital-*' -type f -mtime +"$BACKUP_RETENTION_DAYS" -print -delete \
    | sed 's/^/[backup] removed old /' || true
}

seconds_until_next_run() {
  local now next
  now="$(date -u +%s)"
  next="$(date -u -d "today ${BACKUP_TIME_UTC}" +%s)"
  if [ "$next" -le "$now" ]; then
    next="$(date -u -d "tomorrow ${BACKUP_TIME_UTC}" +%s)"
  fi
  echo $((next - now))
}

case "${1:-schedule}" in
  now)
    backup_now
    ;;
  schedule)
    # Take a first backup right away unless one was made in the last day.
    if [ -z "$(find "$BACKUP_DIR" -maxdepth 1 -name 'bigcapital-*' -type f -mtime -1 2>/dev/null)" ]; then
      backup_now || log "ERROR: backup failed"
    fi
    while true; do
      wait_s="$(seconds_until_next_run)"
      log "next backup in ${wait_s}s (at ${BACKUP_TIME_UTC} UTC)"
      sleep "$wait_s"
      backup_now || log "ERROR: backup failed"
    done
    ;;
  *)
    echo "usage: bigcapital-backup [schedule|now]" >&2
    exit 2
    ;;
esac
