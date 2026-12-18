# Work plan

One codebase, one database and one deployment that serves every customer portal. Each step
was one branch and one pull request, merged only after all of its CI checks passed. CI grew
with the project and now runs: lint, typecheck and unit tests; integration tests on
PostgreSQL 15; the production build; the container stack with its smoke test, cutover
rehearsal and browser tests; and the Terraform and deploy-script checks.

## Milestone 1: multi-tenant core

| PR                                                                                      | Branch                     | What it delivered                                                                                                           |
| --------------------------------------------------------------------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| [#1](https://github.com/SteveKravchenko/multi-tenant-shipment-tracking-portal/pull/1)   | `m1/01-scaffold-ci`        | npm workspaces, TypeScript, ESLint, Prettier, shared rules (slugs, contrast, time zones), CI on every push                  |
| [#2](https://github.com/SteveKravchenko/multi-tenant-shipment-tracking-portal/pull/2)   | `m1/02-database-schema`    | Prisma schema and migrations; each TMS code on exactly one account, composite keys, row-level security, append-only history |
| [#3](https://github.com/SteveKravchenko/multi-tenant-shipment-tracking-portal/pull/3)   | `m1/03-api-tenancy`        | Express API, config, host-based tenant routing, "Portal not found", legacy redirect                                         |
| [#4](https://github.com/SteveKravchenko/multi-tenant-shipment-tracking-portal/pull/4)   | `m1/04-customer-auth`      | Sign-in, host-only session cookies, sign-out, password reset, throttling                                                    |
| [#5](https://github.com/SteveKravchenko/multi-tenant-shipment-tracking-portal/pull/5)   | `m1/05-tms-client-sandbox` | TMS client, status mapping and ETA logic, TMS sandbox                                                                       |
| [#6](https://github.com/SteveKravchenko/multi-tenant-shipment-tracking-portal/pull/6)   | `m1/06-sync-job`           | Multi-code, rate-limited sync with first-time 90-day backfill                                                               |
| [#7](https://github.com/SteveKravchenko/multi-tenant-shipment-tracking-portal/pull/7)   | `m1/07-shipments-api`      | Account-scoped list, search, CSV export, timeline and documents, with the document policy                                   |
| [#8](https://github.com/SteveKravchenko/multi-tenant-shipment-tracking-portal/pull/8)   | `m1/08-isolation-tests`    | Tenant isolation suite (acceptance 3, 4 and 5) on every push                                                                |
| [#9](https://github.com/SteveKravchenko/multi-tenant-shipment-tracking-portal/pull/9)   | `m1/09-branding-storage`   | Logo storage (S3 or local), SVG sanitizing, public branding endpoint                                                        |
| [#10](https://github.com/SteveKravchenko/multi-tenant-shipment-tracking-portal/pull/10) | `m1/10-customer-web`       | Customer portal, branded before sign-in, times in the account’s time zone                                                   |
| [#11](https://github.com/SteveKravchenko/multi-tenant-shipment-tracking-portal/pull/11) | `m1/11-docker-infra`       | Docker image, Terraform (wildcard DNS and certificate, staging and production), deploy workflow                             |

## Milestone 2: admin and users

| PR                                                                                      | Branch                    | What it delivered                                                                    |
| --------------------------------------------------------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------ |
| [#12](https://github.com/SteveKravchenko/multi-tenant-shipment-tracking-portal/pull/12) | `m2/12-staff-google-auth` | Staff Google sign-in limited to the Workspace domain                                 |
| [#13](https://github.com/SteveKravchenko/multi-tenant-shipment-tracking-portal/pull/13) | `m2/13-admin-accounts`    | Accounts API: create, brand, deactivate and reactivate, change history               |
| [#14](https://github.com/SteveKravchenko/multi-tenant-shipment-tracking-portal/pull/14) | `m2/14-tms-codes`         | TMS codes on accounts, with the Check button                                         |
| [#15](https://github.com/SteveKravchenko/multi-tenant-shipment-tracking-portal/pull/15) | `m2/15-users-and-team`    | Users, invitations (single use, 72 hours), roles, last-admin rule, customer Team API |
| [#16](https://github.com/SteveKravchenko/multi-tenant-shipment-tracking-portal/pull/16) | `m2/16-admin-dashboard`   | Admin dashboard with live preview and contrast check                                 |
| [#17](https://github.com/SteveKravchenko/multi-tenant-shipment-tracking-portal/pull/17) | `m2/17-team-page`         | Team page for customer admins                                                        |

## Milestone 3: alerts and launch

| PR                                                                                      | Branch                     | What it delivered                                                                |
| --------------------------------------------------------------------------------------- | -------------------------- | -------------------------------------------------------------------------------- |
| [#18](https://github.com/SteveKravchenko/multi-tenant-shipment-tracking-portal/pull/18) | `m3/18-admin-list-details` | Accounts list columns (users, 30-day shipments, last sign-in) and header preview |
| [#19](https://github.com/SteveKravchenko/multi-tenant-shipment-tracking-portal/pull/19) | `m3/19-alert-settings`     | Per-account alert settings for customer admins and staff                         |
| [#20](https://github.com/SteveKravchenko/multi-tenant-shipment-tracking-portal/pull/20) | `m3/20-alert-emails`       | Branded alert emails through SES, once per event per load, POD links             |
| [#21](https://github.com/SteveKravchenko/multi-tenant-shipment-tracking-portal/pull/21) | `m3/21-cutover`            | First-customer move script, rehearsal in CI, old load links                      |
| [#22](https://github.com/SteveKravchenko/multi-tenant-shipment-tracking-portal/pull/22) | `m3/22-e2e`                | Browser acceptance tests (Playwright) against the container stack in CI          |
| [#23](https://github.com/SteveKravchenko/multi-tenant-shipment-tracking-portal/pull/23) | `m3/23-deps`               | Dependency security updates (npm audit clean) and Dependabot                     |
| [#31](https://github.com/SteveKravchenko/multi-tenant-shipment-tracking-portal/pull/31) | `m3/24-docs-release`       | Operations guide with screenshots, README, release notes, version 1.0.0          |
| [#32](https://github.com/SteveKravchenko/multi-tenant-shipment-tracking-portal/pull/32) | `maint/25-node-24`         | Node 24 LTS runtime (Node 20 is end-of-life) and an npm install-script policy    |
| [#33](https://github.com/SteveKravchenko/multi-tenant-shipment-tracking-portal/pull/33) | `maint/26-tsup-vitest`     | tsup 9 and Vitest 5: same API bundles, same tests, fewer npm overrides           |
| [#34](https://github.com/SteveKravchenko/multi-tenant-shipment-tracking-portal/pull/34) | `maint/27-prisma-7`        | Prisma 7 with the node-postgres driver adapter; same TLS behaviour on RDS        |
| [#35](https://github.com/SteveKravchenko/multi-tenant-shipment-tracking-portal/pull/35) | `maint/28-react-19`        | React 19 for the portal and admin apps, built with Vite 7                        |

## Acceptance

| #   | Check                                                               | Where it is tested                                                                                     |
| --- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 1   | Two accounts branded before sign-in                                 | `e2e` test 1; `admin/accounts.int.test.ts`; `http/tenancy.int.test.ts`                                 |
| 2   | Check shows the TMS name and load count                             | `e2e` test 2; `admin/codes.int.test.ts`                                                                |
| 3   | No cross-account access                                             | `test/isolation.int.test.ts`; `db/database-rules.int.test.ts` (row-level security); `e2e` test 3 and 4 |
| 4   | No cross-subdomain sign-in                                          | `test/isolation.int.test.ts`; `customer/auth.int.test.ts`; `e2e` test 3 and 4                          |
| 5   | No rate confirmations; invoices follow the setting                  | `customer/shipments.int.test.ts`; `test/isolation.int.test.ts`; `e2e` test 5                           |
| 6   | An invite link works once and expires after 72 hours                | `admin/users.int.test.ts`; `customer/team.int.test.ts`; `e2e` test 6                                   |
| 7   | Alerts on/off per account, only that account's recipients, branded  | `alerts/settings.int.test.ts`; `alerts/dispatcher.int.test.ts`; `alerts/emails.test.ts`; `e2e` test 7  |
| 8   | Deactivation blocks sign-ins and emails; reactivation restores them | `admin/accounts.int.test.ts`; `admin/users.int.test.ts`; `alerts/dispatcher.int.test.ts`; `e2e` test 8 |
| 9   | The first customer's users keep their passwords; old links redirect | `cutover/cutover.int.test.ts`; `http/tenancy.int.test.ts`; `deploy/cutover-rehearsal.sh` in CI         |
| 10  | Tests for 3 and 4 run on every push                                 | `.github/workflows/ci.yml`: the integration job and the browser tests                                  |

Paths under `apps/api/src` unless they start with `test/`, `e2e`, `deploy` or `.github`.

## Decisions

- **Tenant from host, user from session, and both must agree.** The API resolves the account
  from the `Host` header before anything else and every customer route compares it with the
  session's account.
- **Two independent separation layers.** Every customer query filters by `account_id`
  explicitly, and PostgreSQL row-level security (as role `portal_tenant`) filters again, so a
  missing filter returns nothing instead of another customer's freight.
- **Host-only cookies.** Customer sessions use the `__Host-` cookie prefix, which browsers
  only accept without a `Domain` attribute, so a session can never reach a sibling subdomain.
- **Deny-by-default documents.** Customers can download BOL and POD, and invoices only when
  the account allows it. Every other TMS document type, including rate confirmations, is
  refused.
- **Codes never move old loads.** A shipment's account is stamped when it is first synced and
  never changes afterwards.
