#!/usr/bin/env bash
# Rehearses the first-customer move (docs/cutover.md) against the container stack, with the
# same commands and image used in production:
#
#   docker compose up -d --wait
#   bash deploy/cutover-rehearsal.sh
#
# Against a development stack instead (API, worker and TMS sandbox running from a checkout):
#
#   BASE=http://127.0.0.1:5173 LEGACY_BASE=http://127.0.0.1:8081 \
#   CUTOVER_CMD="npx tsx apps/api/scripts/cutover.ts" bash deploy/cutover-rehearsal.sh
#
# where LEGACY_BASE is a second API started with the LEGACY_* settings below.
#
# It imports deploy/cutover-example/export.json (a small legacy export with real bcrypt
# hashes), checks that the users sign in with their legacy passwords, waits for the TMS
# history load, turns the alerts on, and checks the old address redirects with the path kept.
# CI runs it on every push. For the rehearsal on a production copy, see docs/cutover.md.
set -euo pipefail
cd "$(dirname "$0")/.."
BASE="${BASE:-http://127.0.0.1:8080}"
PORT="${BASE##*:}"
LEGACY_HOST="tracking.buckeye-legacy.localhost"
EXAMPLE=deploy/cutover-example
SLUG=buckeye
jar=$(mktemp)
started_legacy=false
cleanup() {
  rm -f "$jar"
  if $started_legacy; then docker rm -f portal-legacy-check >/dev/null 2>&1 || true; fi
}
trap cleanup EXIT

fail() { echo "FAIL: $*" >&2; exit 1; }
ok() { echo "ok - $*"; }
host() { echo "Host: $1.localhost:$PORT"; }
status() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
if [ -n "${CUTOVER_CMD:-}" ]; then
  EXPORT_FILE="$PWD/$EXAMPLE/export.json"
  # shellcheck disable=SC2086 # CUTOVER_CMD is a command line
  cutover() { $CUTOVER_CMD "$@"; }
else
  EXPORT_FILE=/tmp/export.json
  docker compose cp "$EXAMPLE/export.json" "api:$EXPORT_FILE"
  cutover() { docker compose exec -T api node dist/cutover.js "$@"; }
fi
sign_in() { # slug email password
  curl -s -o /dev/null -w '%{http_code}' -c "$jar" -H "$(host "$1")" \
    -H "Origin: http://$1.localhost:$PORT" -H 'Content-Type: application/json' \
    -d "$(jq -cn --arg e "$2" --arg p "$3" '{email: $e, password: $p}')" "$BASE/api/auth/sign-in"
}

cutover check --file "$EXPORT_FILE"
ok "export checked against the database and the TMS"

cutover import --file "$EXPORT_FILE" --dry-run >/dev/null
[ "$(status -H "$(host $SLUG)" "$BASE/api/branding")" = 404 ] ||
  fail "a dry run must not create the account"
ok "dry run saved nothing"

cutover import --file "$EXPORT_FILE"
cutover verify --file "$EXPORT_FILE"
if cutover import --file "$EXPORT_FILE" >/dev/null; then fail "a second import must be refused"; fi
ok "imported once; verify matches the export; a second import is refused"

# Running API processes cache "no such portal" for up to TENANT_CACHE_SECONDS (10).
for _ in $(seq 1 20); do
  [ "$(status -H "$(host $SLUG)" "$BASE/api/branding")" = 200 ] && break
  sleep 1
done
curl -fsS -H "$(host $SLUG)" "$BASE/api/branding" |
  jq -e '.name == "Buckeye Appliance Co." and .accentColor == "#1d4ed8"' >/dev/null ||
  fail "new portal branding"
while IFS=$'\t' read -r email password; do
  [ "$(sign_in $SLUG "$email" "$password")" = 200 ] || fail "$email cannot sign in with the legacy password"
done <"$EXAMPLE/passwords.tsv"
ok "every active user signs in at $SLUG with their legacy password"

[ "$(sign_in $SLUG riley.former@buckeye-appliance.example rehearsal-Riley-2026)" = 401 ] ||
  fail "a user deactivated in the legacy portal must not sign in"
[ "$(sign_in acme jordan.price@buckeye-appliance.example rehearsal-Jordan-2026)" = 401 ] ||
  fail "a moved user must not sign in at another portal"
ok "deactivated users stay out; moved users cannot sign in at another portal"

loaded=false
for _ in $(seq 1 60); do
  if cutover status --slug "$SLUG" | jq -e '.historyLoaded and .shipments > 0' >/dev/null; then
    loaded=true
    break
  fi
  sleep 5
done
$loaded || fail "the worker did not load the TMS history for FIRST01 in time"
ok "worker loaded the 90-day history ($(cutover status --slug "$SLUG" | jq .shipments) loads)"

grep -q 'Turned on the Delivered alert' <<<"$(cutover enable-alerts --file "$EXPORT_FILE")" ||
  fail "alerts were not turned on"
ok "alerts turned on after the history load"

until_date=$(date -u -d '+182 days' +%Y-%m-%dT%H:%M:%SZ)
if [ -z "${LEGACY_BASE:-}" ]; then
  LEGACY_BASE=http://127.0.0.1:8081
  started_legacy=true
  docker compose run -d --rm --name portal-legacy-check -p 8081:8080 \
    -e LEGACY_HOSTS="$LEGACY_HOST" -e LEGACY_REDIRECT_SLUG="$SLUG" \
    -e LEGACY_REDIRECT_UNTIL="$until_date" api >/dev/null
fi
for _ in $(seq 1 30); do
  curl -fs "$LEGACY_BASE/healthz" >/dev/null && break
  sleep 1
done

[ "$(sign_in $SLUG casey.nguyen@buckeye-appliance.example rehearsal-Casey-2026)" = 200 ] ||
  fail "sign in again"
load=$(curl -fsS -b "$jar" -H "$(host $SLUG)" "$BASE/api/shipments?pageSize=1" |
  jq -r '.items[0].loadNumber')
path="/shipments/$load?tab=documents"
redirect=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' -H "Host: $LEGACY_HOST" \
  "$LEGACY_BASE$path")
[ "$redirect" = "301 http://$SLUG.localhost:$PORT$path" ] ||
  fail "old address should redirect with the path kept, got: $redirect"
curl -fsS -b "$jar" -H "$(host $SLUG)" "$BASE/api/shipments/$load" |
  jq -e --arg load "$load" '.loadNumber == $load' >/dev/null ||
  fail "a bookmarked legacy link (load number) does not open the shipment"
ok "old address redirects with the path kept, and old shipment links open"
