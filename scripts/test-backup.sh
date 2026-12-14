#!/bin/sh
# Proves the backup script cannot report success for a failed, partial or empty dump. Needs no database.
here="$(cd "$(dirname "$0")" && pwd)"
dir="$(mktemp -d)"
fail=0
result() { if [ "$2" = "ok" ]; then echo "PASS  $1"; else echo "FAIL  $1"; fail=1; fi; }

DUMP_CMD="false" OUT_DIR="$dir" sh "$here/backup.sh" >/dev/null 2>&1; code=$?
if [ "$code" -ne 0 ] && [ -z "$(ls -A "$dir")" ]; then result "failed dump: non-zero exit, nothing left behind" ok; else result "failed dump: non-zero exit, nothing left behind" bad; fi

DUMP_CMD="sh -c 'echo partial output; exit 3'" OUT_DIR="$dir" sh "$here/backup.sh" >/dev/null 2>&1; code=$?
if [ "$code" -ne 0 ] && [ -z "$(ls -A "$dir")" ]; then result "dump that fails after writing output: not published" ok; else result "dump that fails after writing output: not published" bad; fi

DUMP_CMD="true" OUT_DIR="$dir" sh "$here/backup.sh" >/dev/null 2>&1; code=$?
if [ "$code" -ne 0 ] && [ -z "$(ls -A "$dir")" ]; then result "empty dump: rejected" ok; else result "empty dump: rejected" bad; fi

DUMP_CMD="printf 'SELECT 1;\n'" OUT_DIR="$dir" sh "$here/backup.sh" >/dev/null 2>&1; code=$?
file="$(ls "$dir"/contextos-*.sql.gz 2>/dev/null | head -1)"
if [ "$code" -eq 0 ] && [ -n "$file" ] && gzip -t "$file" && [ "$(gunzip -c "$file")" = "SELECT 1;" ] && [ -z "$(ls -A "$dir" | grep '^\.')" ]; then
  result "good dump: verified archive, correct content, no temp files" ok
else result "good dump: verified archive, correct content, no temp files" bad; fi

rm -rf "$dir"
[ "$fail" -eq 0 ] && echo "All backup checks passed" || echo "Backup checks FAILED"
exit "$fail"
