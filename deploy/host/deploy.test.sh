#!/usr/bin/env bash
# Tests deploy.sh with stand-ins for aws, docker and curl. Run: bash deploy/host/deploy.test.sh
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/bin" "$WORK/portal"
cat >"$WORK/portal/host.env" <<'H'
PORTAL_ENV=staging
AWS_REGION=us-east-2
SSM_PATH=/portal/staging
LOG_GROUP=/portal/staging
H

# aws: SSM parameters and the RDS secret come from files the test writes.
cat >"$WORK/bin/aws" <<'A'
#!/usr/bin/env bash
case "$1 $2" in
  "ssm get-parameters-by-path") cat "$FAKE/params.json" ;;
  "ssm get-parameter")
    name=""; while [ $# -gt 0 ]; do [ "$1" = "--name" ] && name="$2"; shift; done
    jq -r --arg n "$name" '.Parameters[] | select(.Name == $n) | .Value' "$FAKE/params.json" ;;
  "secretsmanager get-secret-value") cat "$FAKE/secret.json" ;;
  "ecr get-login-password") echo token ;;
  *) echo "unexpected aws $*" >&2; exit 2 ;;
esac
A
# docker: records every call; "run" of a broken image makes the health check fail.
cat >"$WORK/bin/docker" <<'D'
#!/usr/bin/env bash
echo "docker $*" >>"$FAKE/docker.log"
# Like the real one, "login --password-stdin" reads the password (else the writer gets SIGPIPE).
if [ "$1" = "login" ]; then cat >/dev/null; fi
if [ "$1" = "run" ] && [ "$2" = "-d" ] && [[ "$*" == *portal-api*broken* ]]; then echo broken >"$FAKE/api-image"; fi
if [ "$1" = "run" ] && [ "$2" = "-d" ] && [[ "$*" == *portal-api* ]] && [[ "$*" != *broken* ]]; then echo good >"$FAKE/api-image"; fi
exit 0
D
cat >"$WORK/bin/curl" <<'C'
#!/usr/bin/env bash
[ "$(cat "$FAKE/api-image" 2>/dev/null)" = "good" ]
C
chmod +x "$WORK/bin/"*
export PATH="$WORK/bin:$PATH" FAKE="$WORK" PORTAL_DIR="$WORK/portal" HEALTH_ATTEMPTS=2

params() { # name=value pairs -> SSM JSON
  printf '%s\n' "$@" | jq -R 'split("=") as $p | {Name: ("/portal/staging/" + $p[0]), Value: ($p[1:] | join("="))}' | jq -s '{Parameters: .}' >"$WORK/params.json"
}
fail() { echo "FAIL: $*" >&2; exit 1; }
BASE=(NODE_ENV=production PORTAL_BASE_DOMAIN=portal.example.com DB_HOST=db.internal DB_PORT=5432 DB_NAME=portal DB_SECRET_ARN=arn:secret COMPANY_NAME="Example Freight Co")
echo '{"username":"portal_admin","password":"p@ss/w:rd?#"}' >"$WORK/secret.json"

# 1. A good release: settings rendered, password URL-encoded, DB_* kept out, secrets kept in.
params "${BASE[@]}" TMS_API_KEY=key-123 GOOGLE_CLIENT_ID=gid GOOGLE_CLIENT_SECRET=gsecret SPARE_SECRET=CHANGE_ME
bash "$HERE/deploy.sh" registry.example/portal:good >"$WORK/out.log" 2>&1 || fail "good deploy failed: $(cat "$WORK/out.log")"
env_file="$WORK/portal/app.env"
grep -qx 'DATABASE_URL=postgresql://portal_admin:p%40ss%2Fw%3Ard%3F%23@db.internal:5432/portal?sslmode=require' "$env_file" || fail "DATABASE_URL: $(grep DATABASE_URL "$env_file")"
grep -qx 'TMS_API_KEY=key-123' "$env_file" || fail "secret missing"
grep -qx 'COMPANY_NAME=Example Freight Co' "$env_file" || fail "value with spaces"
grep -q '^DB_' "$env_file" && fail "DB_* settings leaked into the app environment"
grep -q 'SPARE_SECRET' "$env_file" && fail "CHANGE_ME placeholder passed through"
[ "$(stat -c %a "$env_file")" = "600" ] || fail "env file must be private"
grep -q 'prisma migrate deploy' "$WORK/docker.log" || fail "migrations not run"
[ "$(cat "$WORK/portal/current-image")" = "registry.example/portal:good" ] || fail "current image not recorded"
echo "ok - good release installed"

# 2. A release whose API never gets healthy: fails and puts the previous image back.
: >"$WORK/docker.log"
if bash "$HERE/deploy.sh" registry.example/portal:broken >"$WORK/out.log" 2>&1; then fail "broken release reported success"; fi
grep -q 'portal-api.*registry.example/portal:good' "$WORK/docker.log" || fail "no rollback: $(cat "$WORK/out.log" "$WORK/docker.log")"
[ "$(cat "$WORK/portal/current-image")" = "registry.example/portal:good" ] || fail "current image changed"
echo "ok - unhealthy release rolled back"

# 3. The TMS key is still the placeholder: refuse before touching containers.
: >"$WORK/docker.log"
params "${BASE[@]}" TMS_API_KEY=CHANGE_ME GOOGLE_CLIENT_ID=gid GOOGLE_CLIENT_SECRET=gsecret
if out=$(bash "$HERE/deploy.sh" registry.example/portal:good 2>&1); then fail "deployed without TMS key"; fi
grep -q 'Missing setting /portal/staging/TMS_API_KEY' <<<"$out" || fail "unclear message: $out"
[ ! -s "$WORK/docker.log" ] || fail "containers touched without settings"
echo "ok - missing secret refused"
