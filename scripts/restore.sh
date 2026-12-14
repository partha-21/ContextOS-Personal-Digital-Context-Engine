#!/bin/sh
# Restores a backup into a NEW database (it refuses to overwrite an existing one).
# Usage: sh scripts/restore.sh backups/contextos-2026-12-08.sql.gz [target-database]
set -eu
file="${1:?usage: restore.sh BACKUP.sql.gz [target-database]}"
db="${2:-contextos_restore}"
PSQL="${PSQL_CMD:-docker compose exec -T postgres psql -U ctx}"

gzip -t "$file" # never start from a damaged archive
$PSQL -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"$db\"" # fails if it already exists: no accidental overwrite
gunzip -c "$file" | $PSQL -d "$db" -v ON_ERROR_STOP=1 -q
echo "restored $file into database $db"
