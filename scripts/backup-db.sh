#!/usr/bin/env bash
set -euo pipefail

# LuckyDraw PostgreSQL automated backup script
# Supports:
#   1. Direct pg_dump via DATABASE_URL or PGHOST/PGPORT/PGUSER/PGDATABASE
#   2. Docker Compose container fallback (service name: postgres)
# Generates both custom-format (.dump) and compressed SQL (.sql.gz) + SHA-256 checksums,
# and prunes backups older than RETENTION_DAYS (default: 14).

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ -f "${ROOT_DIR}/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "${ROOT_DIR}/.env"
  set +a
fi

BACKUP_DIR="${BACKUP_DIR:-${ROOT_DIR}/backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
TIMESTAMP="$(date -u +"%Y%m%dT%H%M%SZ")"
DB_NAME_EFFECTIVE="${DB_NAME:-${PGDATABASE:-lottery_distribution}}"
DB_USER_EFFECTIVE="${DB_USER:-${PGUSER:-postgres}}"
DOCKER_PG_SERVICE="${DOCKER_PG_SERVICE:-postgres}"

mkdir -p "${BACKUP_DIR}"

DUMP_FILE="${BACKUP_DIR}/${DB_NAME_EFFECTIVE}_${TIMESTAMP}.dump"
SQL_GZ_FILE="${BACKUP_DIR}/${DB_NAME_EFFECTIVE}_${TIMESTAMP}.sql.gz"
CHECKSUM_FILE="${BACKUP_DIR}/${DB_NAME_EFFECTIVE}_${TIMESTAMP}.sha256"

checksum_cmd() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$@"
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$@"
  else
    echo "ERROR: Neither sha256sum nor shasum is installed." >&2
    exit 1
  fi
}

echo "[$(date -u +"%Y-%m-%dT%H:%M:%SZ")] Starting PostgreSQL backup for '${DB_NAME_EFFECTIVE}'..."

if command -v pg_dump >/dev/null 2>&1; then
  if [[ -n "${DATABASE_URL:-}" ]]; then
    pg_dump --format=custom --no-owner --no-privileges --dbname="${DATABASE_URL}" --file="${DUMP_FILE}"
    pg_dump --format=plain --no-owner --no-privileges --dbname="${DATABASE_URL}" | gzip -9 > "${SQL_GZ_FILE}"
  else
    export PGHOST="${DB_HOST:-${PGHOST:-localhost}}"
    export PGPORT="${DB_PORT:-${PGPORT:-5432}}"
    export PGUSER="${DB_USER_EFFECTIVE}"
    export PGPASSWORD="${DB_PASSWORD:-${PGPASSWORD:-}}"
    pg_dump --format=custom --no-owner --no-privileges --dbname="${DB_NAME_EFFECTIVE}" --file="${DUMP_FILE}"
    pg_dump --format=plain --no-owner --no-privileges --dbname="${DB_NAME_EFFECTIVE}" | gzip -9 > "${SQL_GZ_FILE}"
  fi
elif command -v docker >/dev/null 2>&1 && docker compose ps --status running "${DOCKER_PG_SERVICE}" >/dev/null 2>&1; then
  echo "pg_dump not found locally; falling back to 'docker compose exec -T ${DOCKER_PG_SERVICE} pg_dump'..."
  docker compose exec -T "${DOCKER_PG_SERVICE}" \
    pg_dump -U "${DB_USER_EFFECTIVE}" -d "${DB_NAME_EFFECTIVE}" --format=custom --no-owner --no-privileges \
    > "${DUMP_FILE}"
  docker compose exec -T "${DOCKER_PG_SERVICE}" \
    pg_dump -U "${DB_USER_EFFECTIVE}" -d "${DB_NAME_EFFECTIVE}" --format=plain --no-owner --no-privileges \
    | gzip -9 > "${SQL_GZ_FILE}"
else
  echo "ERROR: Neither 'pg_dump' nor a running Docker Compose '${DOCKER_PG_SERVICE}' container is available." >&2
  exit 1
fi

(
  cd "${BACKUP_DIR}"
  checksum_cmd "$(basename "${DUMP_FILE}")" "$(basename "${SQL_GZ_FILE}")" > "${CHECKSUM_FILE}"
)

# Prune backups older than RETENTION_DAYS
find "${BACKUP_DIR}" -maxdepth 1 -type f \( -name "*.dump" -o -name "*.sql.gz" -o -name "*.sha256" \) -mtime "+${RETENTION_DAYS}" -delete

echo "Backup completed successfully:"
echo "  Custom dump : ${DUMP_FILE}"
echo "  SQL gzip    : ${SQL_GZ_FILE}"
echo "  SHA-256     : ${CHECKSUM_FILE}"
echo "  Retention   : ${RETENTION_DAYS} days"
