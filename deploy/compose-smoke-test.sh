#!/usr/bin/env bash
# End-to-end check of the container stack (docker-compose.yml) over plain HTTP:
#
#   docker compose up -d --wait && docker compose run --rm api node dist/seed-dev.js
#   bash deploy/compose-smoke-test.sh
#
# Talks to the API container on 127.0.0.1:8080 and picks the portal with the Host header.
set -euo pipefail
BASE="${BASE:-http://127.0.0.1:8080}"
PORT="${BASE##*:}"
jar=$(mktemp)
staff_jar=$(mktemp)
trap 'rm -f "$jar" "$staff_jar"' EXIT

host() { echo "Host: $1.localhost:$PORT"; }
status() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
fail() { echo "FAIL: $*" >&2; exit 1; }
ok() { echo "ok - $*"; }

curl -fsS "$BASE/healthz" | jq -e '.ok == true' >/dev/null || fail "health check"
ok "health check"

curl -fsS -H "$(host acme)" "$BASE/api/branding" | jq -e '.name == "Acme Foods" and .accentColor == "#0f766e"' >/dev/null ||
  fail "acme branding"
curl -fsS -H "$(host globex)" "$BASE/api/branding" | jq -e '.name == "Globex Industrial"' >/dev/null ||
  fail "globex branding"
ok "each portal has its own branding before sign-in"

grep -q '<div id="root">' <<<"$(curl -fsS -H "$(host acme)" "$BASE/sign-in")" || fail "web app not served"
curl -fsS -H "$(host acme)" "$BASE/api/branding/logo" -o /dev/null || fail "logo not served"
ok "built web app and logo served by the API container"

pod=$(curl -s -w '\n%{http_code}' -H "$(host acme)" "$BASE/pod/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")
if [ "$(tail -n1 <<<"$pod")" != 404 ] || ! grep -q 'Link not valid' <<<"$pod"; then
  fail "proof-of-delivery links should be handled by the API, not the web app"
fi
ok "proof-of-delivery link route is served"

[ "$(status -H "$(host nope)" "$BASE/")" = 404 ] || fail "unknown portal should be 404"
ok "unknown portal is not found"

sign_in() { # slug email
  curl -s -o /dev/null -w '%{http_code}' -c "$jar" -H "$(host "$1")" -H "Origin: http://$1.localhost:$PORT" \
    -H 'Content-Type: application/json' \
    -d "{\"email\":\"$2\",\"password\":\"tracking-demo-1\"}" "$BASE/api/auth/sign-in"
}
[ "$(sign_in acme dana.admin@acme.example)" = 200 ] || fail "acme admin sign-in"
total=$(curl -fsS -b "$jar" -H "$(host acme)" "$BASE/api/shipments?pageSize=1" | jq .total)
[ "$total" -gt 0 ] || fail "acme has no shipments after the sync"
ok "acme user signs in and sees $total shipments synced from the TMS sandbox"

[ "$(status -b "$jar" -H "$(host globex)" "$BASE/api/shipments")" = 401 ] ||
  fail "an acme session must not work at globex"
[ "$(sign_in globex dana.admin@acme.example)" = 401 ] || fail "acme user signed in at globex"
ok "acme session and password do not work at globex"

admin_host="Host: admin.localhost:$PORT"
grep -q '<title>Portal admin</title>' <<<"$(curl -fsS -H "$admin_host" "$BASE/sign-in")" ||
  fail "admin app not served"
[ "$(status -H "$admin_host" "$BASE/api/accounts")" = 401 ] || fail "admin API open without sign-in"
[ "$(status -b "$jar" -H "$admin_host" "$BASE/api/accounts")" = 401 ] ||
  fail "a customer session must not work on the admin site"
[ "$(status -c "$staff_jar" -H "$admin_host" -H "Origin: http://admin.localhost:$PORT" \
  -H 'Content-Type: application/json' -d '{"email":"ops@northbound.example"}' \
  "$BASE/api/auth/dev-sign-in")" = 200 ] || fail "staff dev sign-in"
curl -fsS -b "$staff_jar" -H "$admin_host" "$BASE/api/accounts" |
  jq -e '[.items[].slug] | contains(["acme", "globex"])' >/dev/null || fail "admin account list"
[ "$(status -b "$staff_jar" -H "$(host acme)" "$BASE/api/accounts")" = 404 ] ||
  fail "admin API must not exist on a customer portal"
ok "admin dashboard served; staff sign in there, customers cannot"

grep -qx worker <<<"$(docker compose ps --status running --services)" || fail "worker not running"
ok "sync worker running"
