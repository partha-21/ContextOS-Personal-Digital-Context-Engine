#!/bin/sh
# The readiness helper must fail when nothing answers, and succeed when something does.
here="$(cd "$(dirname "$0")" && pwd)"
fail=0
sh "$here/wait-for-http.sh" http://127.0.0.1:9/never 2 nothing >/dev/null 2>&1; code=$?
if [ "$code" -eq 1 ]; then echo "PASS  readiness check fails (exit 1) when the service never starts"; else echo "FAIL  expected exit 1, got $code"; fail=1; fi
(cd "$(mktemp -d)" && echo ok > health && python3 -m http.server 18765 >/dev/null 2>&1 & echo $! > /tmp/.waitfor.pid)
sh "$here/wait-for-http.sh" http://127.0.0.1:18765/health 10 server >/dev/null 2>&1; code=$?
kill "$(cat /tmp/.waitfor.pid)" 2>/dev/null
if [ "$code" -eq 0 ]; then echo "PASS  readiness check succeeds (exit 0) when the service answers"; else echo "FAIL  expected exit 0, got $code"; fail=1; fi
exit "$fail"
