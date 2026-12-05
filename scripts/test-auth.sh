#!/usr/bin/env bash
# Smoke tests authentification Voyage (localhost).
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
DATA=$(mktemp -d)
PORT=${PORT:-8899}
cleanup() { kill $PID 2>/dev/null || true; rm -rf "$DATA"; }
trap cleanup EXIT
DATA_DIR=$DATA PORT=$PORT HTTPS_PORT=$((PORT+1)) HOST=127.0.0.1 LOCAL_HTTPS=off NO_OPEN=1 PUSH=off TRUST_PROXY=1 \
  node "$ROOT/server/index.js" >/tmp/voyage-auth-smoke.log 2>&1 &
PID=$!
sleep 0.6
BASE=http://127.0.0.1:$PORT
C=$(mktemp)
# LAN setup blocked
echo "$BASE/api/auth/setup" | grep -q .
R=$(curl -sS -X POST "$BASE/api/auth/setup" -H 'Content-Type: application/json' -H 'X-Forwarded-For: 10.1.1.1' -d '{"password":"abcdef","confirm":"abcdef"}')
echo "$R" | grep -qi localhost
# Setup à travers un proxy avec X-Forwarded-For: 127.0.0.1 falsifié : refusé (plus d'usurpation de localhost)
R=$(curl -sS -X POST "$BASE/api/auth/setup" -H 'Content-Type: application/json' -H 'X-Forwarded-For: 127.0.0.1' -d '{"password":"abcdef","confirm":"abcdef"}')
echo "$R" | grep -qi localhost
# Local setup (connexion directe, sans en-tête de proxy)
curl -sS -c "$C" -X POST "$BASE/api/auth/setup" -H 'Content-Type: application/json' -d '{"password":"abcdef","confirm":"abcdef"}' | grep -q '"ok":true'
test -f "$DATA/auth.json"
CODE=$(curl -sS -o /dev/null -w '%{http_code}' "$BASE/api/trips/xxxxxxxxxxxxxxxxxxxxxx")
test "$CODE" = 401
curl -sS -b "$C" -X POST "$BASE/api/auth/logout" >/dev/null
echo "auth smoke OK"
