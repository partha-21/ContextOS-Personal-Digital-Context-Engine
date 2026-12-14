#!/bin/sh
# Waits until URL answers with a success status. Exits 1 on timeout, so a script using it can never carry on
# after a service failed to start.   Usage: sh scripts/wait-for-http.sh URL [seconds] [name]
url="${1:?usage: wait-for-http.sh URL [seconds] [name]}"
seconds="${2:-30}"
name="${3:-$url}"
i=0
while [ "$i" -lt "$seconds" ]; do
  if curl -fsS -o /dev/null "$url" 2>/dev/null; then
    echo "$name is ready"
    exit 0
  fi
  i=$((i + 1))
  sleep 1
done
echo "ERROR: $name did not become ready within ${seconds}s ($url)" >&2
exit 1
