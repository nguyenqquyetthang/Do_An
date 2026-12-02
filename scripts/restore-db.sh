#!/usr/bin/env bash
set -euo pipefail

# LuckyDraw PostgreSQL restore script
# Usage:
#   ./scripts/restore-db.sh <path-to-.dump-or-.sql.gz-or-.sql> [--yes]
# Verifies matching .sha256 checksum if present, then restores via pg_restore/psql
# or falls back to Docker Compose postgres container.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ -f "${ROOT_DIR}/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "${ROOT_DIR}/.env"
  set +a
fi

if [[ $# -lt 1 ]]; then
  echo "Usage: $0 <backup-file (.dump | .sql.gz | .sql)> [--yes]" >&2
  exit 1
fi

BACKUP_FILE="$1"
AUTO_CONFIRM="${2:-}"
DB_NAME_EFFECTIVE="${DB_NAME:-${PGDATABASE:-lottery_distribution}}"
DB_USER_EFFECTIVE="${DB_USER:-${PGUSER:-postgres}}"
DOCKER_PG_SERVICE="${DOCKER_PG_SERVICE:-postgres}"

if [[ ! -f "${BACKUP_FILE}" ]]; then
  echo "ERROR: Backup file not found: ${BACKUP_FILE}" >&2
  exit 1
fi

# Verify SHA-256 checksum if matching .sha256 file exists
BACKUP_DIR="$(cd "$(dirname "${BACKUP_FILE}")" && pwd)"
BACKUP_BASE="$(basename "${BACKUP_FILE}")"
PREFIX="${BACKUP_BASE%.dump}"
PREFIX="${PREFIX%.sql.gz}"
PREFIX="${PREFIX%.sql}"
CHECKSUM_FILE="${BACKUP_DIR}/${PREFIX}.sha256"

if [[ -f "${CHECKSUM_FILE}" ]]; then
  echo "Verifying SHA-256 checksum using ${CHECKSUM_FILE}..."
  expected_line="$(grep " ${BACKUP_BASE}\$" "${CHECKSUM_FILE}" || true)"
  if [[ -n "${expected_line}" ]]; then
    if command -v sha256sum >/dev/null 2>&1; then
      (cd "${BACKUP_DIR}" && printf '%s\n' "${expected_line}" | sha256sum -c -)
    elif command -v shasum >/dev/null 2>&1; then
      (cd "${BACKUP_DIR}" && printf '%s\n' "${expected_line}" | shasum -a 256 -c -)
    fi
  fi
else
  echo "WARN: No matching checksum file (${CHECKSUM_FILE}) found; skipping integrity verification."
fi

if [[ "${AUTO_CONFIRM}" != "--yes" ]]; then
  read -r -p "This will overwrite objects in database '${DB_NAME_EFFECTIVE}'. Continue? [y/N] " reply
  if [[ ! "${reply}" =~ ^[Yy]$ ]]; then
    echo "Restore cancelled."
    exit 0
  fi
fi

echo "[$(date -u +"%Y-%m-%dT%H:%M:%SZ")] Restoring '${BACKUP_FILE}' into '${DB_NAME_EFFECTIVE}'..."

USE_DOCKER=false
if ! command -v psql >/dev/null 2>&1 || ! command -v pg_restore >/dev/null 2>&1; then
  if command -v docker >/dev/null 2>&1 && docker compose ps --status running "${DOCKER_PG_SERVICE}" >/dev/null 2>&1; then
    USE_DOCKER=true
    echo "Local psql/pg_restore unavailable; using Docker Compose '${DOCKER_PG_SERVICE}' container..."
  else
    echo "ERROR: Neither local psql/pg_restore nor running Docker '${DOCKER_PG_SERVICE}' service found." >&2
    exit 1
  fi
fi

if [[ "${USE_DOCKER}" == "false" ]]; then
  export PGHOST="${DB_HOST:-${PGHOST:-localhost}}"
  export PGPORT="${DB_PORT:-${PGPORT:-5432}}"
  export PGUSER="${DB_USER_EFFECTIVE}"
  export PGPASSWORD="${DB_PASSWORD:-${PGPASSWORD:-}}"
  TARGET_ARGS=()
  if [[ -n "${DATABASE_URL:-}" ]]; then
    TARGET_ARGS=(--dbname="${DATABASE_URL}")
  else
    TARGET_ARGS=(--dbname="${DB_NAME_EFFECTIVE}")
  fi

  case "${BACKUP_FILE}" in
    *.dump)
      pg_restore --clean --if-exists --no-owner --no-privileges --single-transaction "${TARGET_ARGS[@]}" "${BACKUP_FILE}"
      ;;
    *.sql.gz)
      gunzip -c "${BACKUP_FILE}" | psql -v ON_ERROR_STOP=1 "${TARGET_ARGS[@]}"
      ;;
    *.sql)
      psql -v ON_ERROR_STOP=1 "${TARGET_ARGS[@]}" -f "${BACKUP_FILE}"
      ;;
    *)
      echo "ERROR: Unsupported backup extension: ${BACKUP_FILE}" >&2
      exit 1
      ;;
  esac
else
  case "${BACKUP_FILE}" in
    *.dump)
      docker compose exec -T "${DOCKER_PG_SERVICE}" \
        pg_restore -U "${DB_USER_EFFECTIVE}" -d "${DB_NAME_EFFECTIVE}" --clean --if-exists --no-owner --no-privileges --single-transaction \
        < "${BACKUP_FILE}"
      ;;
    *.sql.gz)
      gunzip -c "${BACKUP_FILE}" | docker compose exec -T "${DOCKER_PG_SERVICE}" \
        psql -v ON_ERROR_STOP=1 -U "${DB_USER_EFFECTIVE}" -d "${DB_NAME_EFFECTIVE}"
      ;;
    *.sql)
      docker compose exec -T "${DOCKER_PG_SERVICE}" \
        psql -v ON_ERROR_STOP=1 -U "${DB_USER_EFFECTIVE}" -d "${DB_NAME_EFFECTIVE}" \
        < "${BACKUP_FILE}"
      ;;
    *)
      echo "ERROR: Unsupported backup extension: ${BACKUP_FILE}" >&2
      exit 1
      ;;
  esac
fi

echo "[$(date -u +"%Y-%m-%dT%H:%M:%SZ")] Restore completed successfully."
