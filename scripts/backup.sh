#!/bin/sh
# Backs up the ContextOS database to backups/contextos-YYYY-MM-DD.sql.gz.
# A backup file is published only after pg_dump succeeded, the dump is non-empty, and the archive passed `gzip -t`,
# so a failed dump can never leave a file that looks like a good backup.
# Restore it into a fresh database with scripts/restore.sh.
set -eu

DUMP_CMD="${DUMP_CMD:-docker compose exec -T postgres pg_dump -U ctx contextos}"
OUT_DIR="${OUT_DIR:-backups}"
KEEP_DAYS="${KEEP_DAYS:-14}"

mkdir -p "$OUT_DIR"
tmp="$(mktemp "$OUT_DIR/.backup-XXXXXX")"
trap 'rm -f "$tmp" "$tmp.gz"' EXIT

# The exit code of pg_dump itself is checked (a pipe into gzip would hide it in plain sh).
if ! sh -c "$DUMP_CMD" > "$tmp"; then
  echo "ERROR: the database dump failed; no backup was written" >&2
  exit 1
fi
if [ ! -s "$tmp" ]; then
  echo "ERROR: the dump is empty; no backup was written" >&2
  exit 1
fi
gzip -c "$tmp" > "$tmp.gz"
if ! gzip -t "$tmp.gz"; then
  echo "ERROR: the archive failed verification; no backup was written" >&2
  exit 1
fi
final="$OUT_DIR/contextos-$(date +%F).sql.gz"
mv "$tmp.gz" "$final" # atomic: the final name only ever points at a verified archive
find "$OUT_DIR" -name 'contextos-*.sql.gz' -mtime +"$KEEP_DAYS" -delete
echo "backup done: $final"
