#!/bin/sh
set -eu

psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  --set ON_ERROR_STOP=1 \
  --file /docker-init/init.sql

for migration in /docker-init/migrations/*.sql; do
  [ -f "$migration" ] || continue
  echo "Applying database migration: $(basename "$migration")"
  psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
    --set ON_ERROR_STOP=1 \
    --file "$migration"
done
