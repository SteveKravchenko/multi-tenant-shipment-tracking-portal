#!/usr/bin/env bash
# Installs one release on the app host. Run as root through SSM Run Command by the deploy
# workflow, or by hand from an SSM session:
#
#   sudo /opt/portal/deploy.sh <account>.dkr.ecr.<region>.amazonaws.com/portal:<git-sha>
#
# Steps: settings from SSM -> pull image -> database migrations -> replace the API and worker
# containers -> wait until the API answers /healthz. If the new API never becomes healthy the
# previous image is started again and the script fails.
set -euo pipefail

IMAGE="${1:?usage: deploy.sh <image>}"
PORTAL_DIR="${PORTAL_DIR:-/opt/portal}"
# shellcheck disable=SC1091
source "$PORTAL_DIR/host.env" # PORTAL_ENV, AWS_REGION, SSM_PATH, LOG_GROUP
ENV_FILE="$PORTAL_DIR/app.env"
CURRENT_FILE="$PORTAL_DIR/current-image"
HEALTH_ATTEMPTS="${HEALTH_ATTEMPTS:-60}"

log() { echo "[deploy $(date -u +%H:%M:%S)] $*"; }

render_env() {
  local tmp
  tmp=$(mktemp "$PORTAL_DIR/app.env.XXXXXX")
  chmod 600 "$tmp"
  aws ssm get-parameters-by-path --region "$AWS_REGION" --path "$SSM_PATH" --recursive \
    --with-decryption --output json \
    | jq -r --arg p "$SSM_PATH/" '
        .Parameters[]
        | select(.Value != "CHANGE_ME")
        | (.Name | ltrimstr($p)) as $k
        | select($k | test("^[A-Z][A-Z0-9_]*$"))
        | select($k | startswith("DB_") | not)
        | "\($k)=\(.Value | gsub("\n"; " "))"' >"$tmp"

  # The database password lives in the RDS-managed secret, never in SSM or Terraform state.
  local secret_arn host port name creds user pass
  secret_arn=$(aws ssm get-parameter --region "$AWS_REGION" --name "$SSM_PATH/DB_SECRET_ARN" --query Parameter.Value --output text)
  host=$(aws ssm get-parameter --region "$AWS_REGION" --name "$SSM_PATH/DB_HOST" --query Parameter.Value --output text)
  port=$(aws ssm get-parameter --region "$AWS_REGION" --name "$SSM_PATH/DB_PORT" --query Parameter.Value --output text)
  name=$(aws ssm get-parameter --region "$AWS_REGION" --name "$SSM_PATH/DB_NAME" --query Parameter.Value --output text)
  creds=$(aws secretsmanager get-secret-value --region "$AWS_REGION" --secret-id "$secret_arn" --query SecretString --output text)
  user=$(jq -r '.username | @uri' <<<"$creds")
  pass=$(jq -r '.password | @uri' <<<"$creds")
  echo "DATABASE_URL=postgresql://${user}:${pass}@${host}:${port}/${name}?sslmode=require" >>"$tmp"

  local required
  for required in ${REQUIRED_SETTINGS:-TMS_API_KEY GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET}; do
    if ! grep -q "^${required}=" "$tmp"; then
      rm -f "$tmp"
      echo "Missing setting $SSM_PATH/$required (still CHANGE_ME?). Set it with:" >&2
      echo "  aws ssm put-parameter --overwrite --type SecureString --name $SSM_PATH/$required --value ..." >&2
      exit 1
    fi
  done
  mv "$tmp" "$ENV_FILE"
}

logging_args() {
  local stream="$1"
  echo "--log-driver=awslogs --log-opt awslogs-region=$AWS_REGION --log-opt awslogs-group=$LOG_GROUP --log-opt awslogs-stream=$stream"
}

start_containers() {
  local image="$1"
  docker rm -f portal-api portal-worker >/dev/null 2>&1 || true
  # shellcheck disable=SC2046
  docker run -d --name portal-api --restart unless-stopped \
    --env-file "$ENV_FILE" -p 8080:8080 \
    $(logging_args "api") "$image" >/dev/null
  # shellcheck disable=SC2046
  docker run -d --name portal-worker --restart unless-stopped \
    --env-file "$ENV_FILE" \
    $(logging_args "worker") "$image" node --enable-source-maps dist/worker.js >/dev/null
}

wait_healthy() {
  for _ in $(seq 1 "$HEALTH_ATTEMPTS"); do
    if curl -fsS --max-time 2 http://127.0.0.1:8080/healthz >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  return 1
}

log "environment $PORTAL_ENV, image $IMAGE"
render_env
log "settings loaded from $SSM_PATH"

registry="${IMAGE%%/*}"
aws ecr get-login-password --region "$AWS_REGION" | docker login --username AWS --password-stdin "$registry" >/dev/null
docker pull --quiet "$IMAGE"

log "running database migrations"
# shellcheck disable=SC2046
docker run --rm --env-file "$ENV_FILE" $(logging_args "migrate") "$IMAGE" \
  /app/node_modules/.bin/prisma migrate deploy

previous=$(cat "$CURRENT_FILE" 2>/dev/null || true)
log "starting API and worker"
start_containers "$IMAGE"

if wait_healthy; then
  echo "$IMAGE" >"$CURRENT_FILE"
  log "healthy: $IMAGE"
  docker image prune -af --filter "until=168h" >/dev/null || true
  exit 0
fi

log "API did not become healthy; last API log lines:"
docker logs --tail 50 portal-api 2>&1 || true
if [ -n "$previous" ] && [ "$previous" != "$IMAGE" ]; then
  log "rolling back to $previous"
  start_containers "$previous"
  if wait_healthy; then log "rolled back"; else log "rollback also unhealthy"; fi
fi
exit 1
