# Shipment tracking portal (multi-tenant)

One codebase, one database and one deployment that serves a branded tracking portal to every
customer at its own subdomain (`acme.ourportaldomain.com`), plus an internal admin dashboard
at `admin.ourportaldomain.com`.

> Work in progress. See [docs/PLAN.md](docs/PLAN.md) for the milestones and the step each
> pull request delivers.

## Repository layout

| Path              | What it is                                                          |
| ----------------- | ------------------------------------------------------------------- |
| `packages/shared` | Rules shared by every app: slugs, accent-color contrast, time zones |

## Development

Requirements: Node.js 20+, PostgreSQL 15+.

```bash
npm install
npm run lint && npm run typecheck && npm test
```
