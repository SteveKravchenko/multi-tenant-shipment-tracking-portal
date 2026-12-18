# Deployment and infrastructure

Everything runs in one AWS account and region (default `us-east-2`), defined in Terraform
under [`infra/terraform`](../infra/terraform):

```
                Route 53: *.portal.example.com  (+ legacy tracking.example.com)
                                   │
                    Application Load Balancer (wildcard ACM certificate, HTTP → HTTPS)
                                   │  port 8080, health check /healthz
                ┌──────────────────┴──────────────────┐
                │ EC2 app host (Amazon Linux 2023)     │
                │   portal-api     (API + web apps)    │──► TMS API
                │   portal-worker  (TMS sync, alerts)  │──► SES (email)
                └──────────────────┬──────────────────┘──► S3 (logos)
                                   │
                RDS PostgreSQL 15 (private subnets, password in Secrets Manager)
```

- **One image, three commands.** The API (it also serves the customer and admin apps), the
  sync worker and database migrations all run from the same Docker image.
- **The host decides the portal.** The load balancer forwards every hostname to the app, which
  reads the `Host` header: `admin.<base>` is the admin dashboard, `<slug>.<base>` is a customer
  portal, a legacy hostname redirects, and anything else gets "Portal not found".
- **Settings** live in SSM Parameter Store under `/portal/<env>/`. Terraform writes the
  non-secret ones; secrets are placeholders (`CHANGE_ME`) that you set with the AWS CLI, so
  they never sit in Terraform state or in git.
- **No SSH.** Shell access and database tunnels go through SSM Session Manager.

| Stack                 | Creates                                                                                                                    |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `envs/shared`         | ECR repository, GitHub Actions OIDC provider, one deploy role per environment                                              |
| `envs/staging`        | VPC, ALB, wildcard certificate and DNS, app host, RDS (single-AZ), logos bucket, SES identity, settings, logs, alarms      |
| `envs/production`     | The same, with Multi-AZ RDS, 14-day backups, deletion protection, 90-day logs, and the legacy hostname certificate and DNS |
| `modules/environment` | The module both environments use                                                                                           |

## One-time setup

You need: an AWS account with admin access for the first apply, the AWS CLI, Terraform 1.10+,
and a Route 53 hosted zone for your domain.

1. **State bucket.** Create an S3 bucket for Terraform state (versioning on, public access
   blocked). For each stack copy `backend.hcl.example` to `backend.hcl` and fill it in.

2. **Shared stack.**

   ```bash
   cd infra/terraform/envs/shared
   cp terraform.tfvars.example terraform.tfvars   # set github_repository
   terraform init -backend-config=backend.hcl
   terraform apply
   ```

   If the account already has the GitHub OIDC provider, set
   `create_github_oidc_provider = false`.

3. **GitHub.** Under _Settings → Environments_ create `staging` and `production`; give
   `production` required reviewers. Under _Settings → Variables_ add the repository variables:

   | Variable                     | Value                                   |
   | ---------------------------- | --------------------------------------- |
   | `AWS_REGION`                 | e.g. `us-east-2`                        |
   | `ECR_REPOSITORY_URL`         | output `ecr_repository_url` of `shared` |
   | `AWS_DEPLOY_ROLE_STAGING`    | output `deploy_role_staging_arn`        |
   | `AWS_DEPLOY_ROLE_PRODUCTION` | output `deploy_role_production_arn`     |
   | `STAGING_BASE_DOMAIN`        | e.g. `portal-staging.example.com`       |
   | `PRODUCTION_BASE_DOMAIN`     | e.g. `portal.example.com`               |

   No AWS keys are stored in GitHub: workflows assume the roles through OIDC, and each role
   can only deploy to hosts tagged with its own environment.

4. **Staging.** Put staging on its own domain (`portal-staging.example.com`, not
   `staging.portal.example.com`), so a production portal slug can never collide with it.

   ```bash
   cd ../staging
   cp terraform.tfvars.example terraform.tfvars   # domain, zone id, TMS URL, alarm email
   terraform init -backend-config=backend.hcl
   terraform apply
   ```

   Then set the secrets (the deploy refuses to start without them):

   ```bash
   aws ssm put-parameter --overwrite --type SecureString \
     --name /portal/staging/TMS_API_KEY --value '...'
   aws ssm put-parameter --overwrite --type SecureString \
     --name /portal/staging/GOOGLE_CLIENT_ID --value '...apps.googleusercontent.com'
   aws ssm put-parameter --overwrite --type SecureString \
     --name /portal/staging/GOOGLE_CLIENT_SECRET --value '...'
   ```

   **Google sign-in for staff.** In the Google Cloud console of your Workspace organization:
   set the OAuth consent screen's user type to _Internal_ (only accounts of your Workspace can
   use it), then create an _OAuth client ID_ of type _Web application_ with the authorized
   redirect URI `https://admin.<base_domain>/api/auth/google/callback` (one per environment).
   The app also checks every sign-in itself: the ID token must carry your Workspace domain
   (`staff_google_domain`) in its `hd` claim, so personal Gmail accounts are refused.

5. **Email.** SES starts in sandbox mode (it only delivers to verified addresses). Request
   production access once for the account and region in the SES console. The DKIM records are
   created by Terraform; the identity turns "verified" within minutes. Production always sends
   through SES (`MAIL_DRIVER=ses`, from `MAIL_FROM`); development and the local Docker stack
   write emails to the log instead.

6. **First deploy.** Run the _Deploy_ workflow (environment `staging`), or push to `main`.
   Then sign in at `https://admin.<staging domain>` and create a test account with a real TMS
   customer code.

   **TMS call budget:** the TMS allows 60 calls a minute per API key. If staging and
   production share one key, give staging a small share (the example sets
   `TMS_SYNC_CALLS_PER_MINUTE = 10`, `TMS_WEB_CALLS_PER_MINUTE = 5`) and lower production's
   to match (for example 35 + 10), or ask the TMS vendor for a second key.

7. **Production.** Same as staging in `envs/production`, plus `legacy_hostnames` and the
   `LEGACY_*` settings for the first customer's old address. Set
   `/portal/production/TMS_API_KEY`, then promote a staging-tested commit (below).

## Deploying

- **Staging** deploys automatically: every commit on `main` that passes CI is built once,
  pushed to ECR as `<repo>:<commit-sha>` and installed on the staging host.
- **Production** is a promotion of an image already running on staging: run the _Deploy_
  workflow with `environment = production` and `image_tag = <commit-sha>` (the staging run's
  summary prints the command). The image is never rebuilt.

On the host, [`deploy/host/deploy.sh`](../deploy/host/deploy.sh) (sent with each release through
SSM Run Command) renders settings from SSM, pulls the image, runs `prisma migrate deploy`,
replaces the `portal-api` and `portal-worker` containers and waits for `/healthz`. If the new
API never becomes healthy, it starts the previous image again and the workflow fails. Expect a
few seconds of 502s while the API container is replaced (one app host).

**Migrations must be backward compatible** (add columns and tables; drop them a release
later), because a rollback runs the previous image against the migrated database.

**Rollback:** run the _Deploy_ workflow for the environment with the previous good commit SHA.

## Operating

| Task              | How                                                                                                                                                                                                                      |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Logs              | CloudWatch Logs group `/portal/<env>`, streams `api`, `worker`, `migrate`. One JSON line per request; errors have `"level":50`.                                                                                          |
| Alarms            | SNS topic `portal-<env>-alarms` (email subscription): no healthy host, 5xx burst, error log lines, database CPU and storage, host status checks.                                                                         |
| Shell on the host | `aws ssm start-session --target <app_instance_id>`, then `sudo docker ps`, `sudo docker logs portal-worker`.                                                                                                             |
| Database (psql)   | `aws ssm start-session --target <app_instance_id> --document-name AWS-StartPortForwardingSessionToRemoteHost --parameters host=<database_endpoint>,portNumber=5432,localPortNumber=15432`, password from the RDS secret. |
| Change a setting  | `aws ssm put-parameter --overwrite --name /portal/<env>/NAME --value ...`, then redeploy (settings are read at deploy time).                                                                                             |
| Backups           | RDS automated backups (7 days staging, 14 production) with point-in-time restore.                                                                                                                                        |
| Replace the host  | `terraform apply -replace=module.environment.aws_instance.app`, then redeploy. The host keeps no state.                                                                                                                  |

### Alert emails

After each sync (every `SYNC_INTERVAL_MINUTES`), the worker emails the picked up, running late
and delivered alerts that each account has turned on. How it behaves:

- **Once per load.** Each event is recorded in `alert_deliveries` (unique per load and event)
  before it is sent. A failed send is retried on the next two runs, never to an address that
  already got it; after three attempts the row is marked `FAILED` with the reason.
- **No old news.** Only events newer than `ALERT_LOOKBACK_HOURS` (24), newer than the moment
  the alert was turned on, and newer than the account's last reactivation are sent. Loads
  loaded by a code's 90-day backfill do not send anything.
- **Deactivated accounts send nothing**, including emails that were waiting for a retry.
- **Recipients** are the account users picked on the alert (deactivated users are skipped)
  and its outside addresses. Each recipient gets their own email.
- **Delivered emails** carry a proof-of-delivery link (`/pod/<token>` on the account's
  subdomain) that works without signing in for `POD_LINK_DAYS` (30), so outside addresses
  can use it. It only ever returns the load's POD, never a rate confirmation or invoice.

To see what was sent for a load:

```sql
SELECT event, status, attempts, recipients, detail, created_at, sent_at
FROM alert_deliveries WHERE shipment_id = (SELECT id FROM shipments WHERE load_number = '48213');
```

### Moving the first customer

See [cutover.md](cutover.md): the export format, the rehearsal on a production copy, the
move-day steps and the six-month redirect of the old address.

## Rough monthly cost (us-east-2, on-demand)

Staging is about **$60** (t3.small, db.t4g.micro, ALB, public IPv4 addresses). Production is
about **$120** (t3.medium, Multi-AZ db.t4g.small, ALB). Email and S3 cost cents at this volume.
These are estimates: check the AWS pricing calculator for your usage.

## Running the stack locally

```bash
docker compose up --build -d
docker compose run --rm api node dist/seed-dev.js   # two demo portals with TMS sandbox data
open http://acme.localhost:8080                       # dana.admin@acme.example / tracking-demo-1
```

CI runs the same stack on every push (`Container image and stack smoke test`), signs in over
HTTP and checks that an Acme session and password do not work at Globex.
