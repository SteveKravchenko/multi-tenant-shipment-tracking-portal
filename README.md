# Shipment tracking portal (multi-tenant)

One codebase, one database and one deployment that serves a branded tracking portal to every
customer at its own subdomain (`acme.ourportaldomain.com`), plus an internal admin dashboard
at `admin.ourportaldomain.com`.

<img src="docs/images/ops-7-portal.png" width="720" alt="A customer's shipments in their own branded portal">

**Version 1.0.0.** All three milestones are done. [docs/PLAN.md](docs/PLAN.md) lists the pull
request behind each step and where each acceptance check is tested.

## What it does

- **A portal per customer.** Each account has its own subdomain, logo, accent color (with a
  4.5:1 contrast check), time zone and invoice setting. The sign-in page is branded before
  anyone signs in. An unknown or deactivated subdomain shows a plain "Portal not found" page.
- **Separated data.** TMS codes map to exactly one account, enforced in the database. Every
  customer request is filtered by account in the code and again by PostgreSQL row-level
  security. Another account's shipment answers 404, sessions are scoped to one subdomain, and
  rate confirmations are never shown.
- **Admin dashboard** for staff, with Google sign-in. It covers accounts, TMS codes with a
  Check, users and invitations, alerts, deactivation and an append-only change history.
- **Customer admins** invite and manage their own team and alert settings.
- **Alert emails** (picked up, running late, delivered) per account, branded, sent once per
  event per load, with a proof-of-delivery link.
- **First-customer move**: a script that imports the current customer with their existing
  passwords, rehearsed in CI. The old address redirects with the path kept.

## Documentation

| Document                               | For                                                      |
| -------------------------------------- | -------------------------------------------------------- |
| [Operations guide](docs/ops-guide.md)  | Setting up a new customer portal, with screenshots       |
| [Deployment](docs/deployment.md)       | AWS infrastructure, configuration, deploys, alert emails |
| [First-customer move](docs/cutover.md) | Rehearsing and running the move from the old portal      |
| [Plan and acceptance](docs/PLAN.md)    | The pull request for each step, and the acceptance tests |
| [Release notes](CHANGELOG.md)          | What each version contains                               |

## Repository layout

| Path               | What it is                                                                    |
| ------------------ | ----------------------------------------------------------------------------- |
| `apps/api`         | Express API, TMS sync worker, Prisma schema and migrations                    |
| `apps/web`         | Customer portal (React + Vite), served on each account's subdomain            |
| `apps/admin`       | Internal admin dashboard (React + Vite), served on `admin.<base domain>`      |
| `apps/tms-sandbox` | Stand-in for the TMS REST API, for local development and CI                   |
| `packages/shared`  | Rules shared by every app: slugs, accent-color contrast, time zones, statuses |
| `infra/terraform`  | AWS infrastructure: shared, staging and production stacks                     |
| `deploy`           | Host deploy script (run through SSM) and the container smoke test             |
| `e2e`              | Browser acceptance tests (Playwright), run in CI against the container stack  |
| `docs`             | Operations guide, deployment, cutover runbook and plan (see above)            |

## Run it with Docker

```bash
docker compose up --build -d
docker compose run --rm api node dist/seed-dev.js   # two demo portals with TMS sandbox data
```

Open <http://acme.localhost:8080> or <http://globex.localhost:8080> and sign in as
`dana.admin@acme.example` / `lee.admin@globex.example` with password `tracking-demo-1`.

The admin dashboard is at <http://admin.localhost:8080>. Locally it offers a development
sign-in for any `@northbound.example` address; staging and production use Google sign-in
limited to the company's Workspace domain.

## Browser acceptance tests

The acceptance checks run in Chromium against the Docker stack above, on every push in CI. The
HTML report, with a screenshot of each check, is uploaded as the `acceptance-report` artifact.

```bash
cd e2e
npm ci && npx playwright install chromium
npx playwright test                # report: e2e/playwright-report/index.html
```

Run them on a freshly seeded stack: they invite users, switch alerts and deactivate and
reactivate Globex. The set-password links allow 5 checks per 15 minutes, so a second run within
15 minutes is refused at the invitation test. For a development stack, set `E2E_PORT` and
`E2E_MAIL_LOG` (a command that prints the API log, where development emails are written).

## Development

Requirements: Node.js 24+, PostgreSQL 15+.

```bash
npm install
npm run lint && npm run typecheck && npm test
TEST_DATABASE_ADMIN_URL=postgresql://postgres:postgres@localhost:5432/postgres npm run test:integration
```

Dev servers (API on :8080, customer portal with hot reload on :5173, TMS sandbox on :4010):

```bash
npx tsx apps/tms-sandbox/src/main.ts
DATABASE_URL=postgresql://... PORTAL_BASE_DOMAIN=localhost PUBLIC_URL_SCHEME=http \
  PUBLIC_URL_PORT=5173 STAFF_GOOGLE_DOMAIN=northbound.example STAFF_DEV_SIGN_IN=true \
  npm run dev -w @portal/api
npm run dev -w @portal/web          # then open http://acme.localhost:5173
npm run dev -w @portal/admin        # then open http://admin.localhost:5174
```
