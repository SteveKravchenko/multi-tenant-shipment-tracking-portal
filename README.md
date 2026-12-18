# Shipment tracking portal (multi-tenant)

One codebase, one database and one deployment that serves a branded tracking portal to every
customer at its own subdomain (`acme.ourportaldomain.com`), plus an internal admin dashboard
at `admin.ourportaldomain.com`.

> Work in progress. See [docs/PLAN.md](docs/PLAN.md) for the milestones and the step each
> pull request delivers.

## Repository layout

| Path               | What it is                                                                         |
| ------------------ | ---------------------------------------------------------------------------------- |
| `apps/api`         | Express API, TMS sync worker, Prisma schema and migrations                         |
| `apps/web`         | Customer portal (React + Vite), served on each account's subdomain                 |
| `apps/admin`       | Internal admin dashboard (React + Vite), served on `admin.<base domain>`           |
| `apps/tms-sandbox` | Stand-in for the TMS REST API, for local development and CI                        |
| `packages/shared`  | Rules shared by every app: slugs, accent-color contrast, time zones, statuses      |
| `infra/terraform`  | AWS infrastructure: shared, staging and production stacks                          |
| `deploy`           | Host deploy script (run through SSM) and the container smoke test                  |
| `docs`             | [Plan](docs/PLAN.md), [deployment](docs/deployment.md), [cutover](docs/cutover.md) |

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

## Development

Requirements: Node.js 20+, PostgreSQL 15+.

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
