#!/usr/bin/env bash
# Runs deploy/host/deploy.sh on an environment's app host through SSM Run Command and streams
# its output. Used by .github/workflows/deploy.yml; works from a laptop with AWS credentials too:
#
#   deploy/ssm-deploy.sh staging 123456789012.dkr.ecr.us-east-2.amazonaws.com/portal:<git-sha>
set -euo pipefail

ENVIRONMENT="${1:?usage: ssm-deploy.sh <staging|production> <image>}"
IMAGE="${2:?usage: ssm-deploy.sh <staging|production> <image>}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

instance=$(aws ec2 describe-instances \
  --filters "Name=tag:Project,Values=portal" "Name=tag:Environment,Values=$ENVIRONMENT" \
  "Name=tag:Role,Values=app" "Name=instance-state-name,Values=running" \
  --query 'Reservations[].Instances[].InstanceId' --output text)
if [ -z "$instance" ] || [ "$(wc -w <<<"$instance")" -ne 1 ]; then
  echo "Expected exactly one running $ENVIRONMENT app host, found: '${instance}'" >&2
  exit 1
fi

# The deploy script travels with the release, so host changes are reviewed and versioned too.
script_b64=$(base64 -w0 "$HERE/host/deploy.sh")
params=$(jq -n --arg s "$script_b64" --arg image "$IMAGE" '{
  commands: [
    "set -eu",
    "echo \($s) | base64 -d > /opt/portal/deploy.sh",
    "chmod 0750 /opt/portal/deploy.sh",
    "/opt/portal/deploy.sh \($image)"
  ],
  executionTimeout: ["900"]
}')

command_id=$(aws ssm send-command --instance-ids "$instance" \
  --document-name AWS-RunShellScript \
  --comment "portal deploy $ENVIRONMENT" \
  --parameters "$params" \
  --query Command.CommandId --output text)
echo "SSM command $command_id on $instance"

status=Pending
for _ in $(seq 1 180); do
  sleep 5
  status=$(aws ssm get-command-invocation --command-id "$command_id" --instance-id "$instance" \
    --query Status --output text 2>/dev/null || echo Pending)
  case "$status" in Pending | InProgress | Delayed) continue ;; *) break ;; esac
done

aws ssm get-command-invocation --command-id "$command_id" --instance-id "$instance" \
  --query '[StandardOutputContent, StandardErrorContent]' --output text || true
echo "Deploy finished with status: $status"
[ "$status" = "Success" ]
