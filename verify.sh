#!/bin/sh
# Runs every check: secrets, backend, frontend, Java ranker and the shell scripts. Stops at the first failure.
set -e
echo "=== Secrets ==="
node scripts/check-secrets.mjs
for dir in backend frontend; do
  if [ ! -d "$dir/node_modules" ]; then
    echo "ERROR: $dir/node_modules is missing. Run 'npm install' in backend and in frontend first." >&2
    exit 1
  fi
done
echo "=== Backend: types, lint, formatting, unit tests ==="
(cd backend && npm run verify)
echo "=== Frontend: types, lint, formatting, build ==="
(cd frontend && npm run verify)
echo "=== Shell scripts: backup safety and readiness checks ==="
sh scripts/test-backup.sh
if command -v curl >/dev/null 2>&1 && command -v python3 >/dev/null 2>&1; then sh scripts/test-wait-for.sh; else echo "(readiness test skipped: curl or python3 missing)"; fi
if command -v javac >/dev/null 2>&1; then
  echo "=== Java ranker: compile and tests ==="
  (cd ranker && sh build.sh && java -cp out ctx.Tests)
else
  echo "=== Java ranker: skipped, JDK 25 not found ==="
fi
echo "ALL CHECKS PASSED"
