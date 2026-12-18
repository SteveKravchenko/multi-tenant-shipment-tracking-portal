# Work plan

One codebase, one database and one deployment that serves every customer portal.
Each step below is one branch and one pull request. A step is merged only when lint,
typecheck, unit tests, integration tests and the production build pass.

## Milestone 1 — Multi-tenant core

| Step | Branch                   | Scope                                                                                                                        |
| ---- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| 1    | `m1/01-scaffold-ci`      | npm workspaces, TypeScript, ESLint, Prettier, shared rules (slugs, contrast, time zones), CI on every push                   |
| 2    | `m1/02-database-schema`  | Prisma schema and migrations: accounts, TMS codes, users, shipments, sessions, tokens, alerts, immutable change history, RLS |
| 3    | `m1/03-api-tenancy`      | Express API, config, host-based tenant routing, "Portal not found", legacy redirect                                          |
| 4    | `m1/04-customer-auth`    | Sign-in, host-only session cookies, sign-out, password reset, throttling                                                     |
| 5    | `m1/05-tms-sync`         | TMS client, status mapping, ETA logic, TMS sandbox, multi-code rate-limited sync, 90-day backfill                            |
| 6    | `m1/06-shipments-api`    | Scoped list, search, CSV export, timeline, document proxy with document policy                                               |
| 7    | `m1/07-isolation-tests`  | Tenant isolation suite (acceptance 3, 4 and 5) running on every push                                                         |
| 8    | `m1/08-branding-storage` | Logo storage (S3 / local), SVG sanitizing, branding endpoint                                                                 |
| 9    | `m1/09-customer-web`     | React customer portal with branding before sign-in, time zones                                                               |
| 10   | `m1/10-docker-infra`     | Dockerfile, compose, Terraform (wildcard DNS + certificate, staging), deploy workflow                                        |

## Milestone 2 — Admin and users

| Step | Branch                   | Scope                                                                                     |
| ---- | ------------------------ | ----------------------------------------------------------------------------------------- |
| 11   | `m2/11-staff-auth`       | Google sign-in for staff, limited to the company Workspace domain                         |
| 12   | `m2/12-admin-accounts`   | Accounts list and form API, logo upload, activate / deactivate, change history            |
| 13   | `m2/13-admin-codes`      | TMS code mapping with Check, first-time 90-day backfill                                   |
| 14   | `m2/14-users-roles`      | Invitations (72 h, single use), roles, deactivation, last-admin rule (staff and customer) |
| 15   | `m2/15-admin-web`        | Admin dashboard UI with live preview and contrast check                                   |
| 16   | `m2/16-customer-team-ui` | Customer admin team screens, invitation acceptance                                        |

## Milestone 3 — Alerts and launch

| Step | Branch            | Scope                                                                        |
| ---- | ----------------- | ---------------------------------------------------------------------------- |
| 17   | `m3/17-alerts`    | Per-account alert settings, branded emails via SES, once-per-load rule       |
| 18   | `m3/18-alerts-ui` | Alert settings screens (customer admin and staff)                            |
| 19   | `m3/19-cutover`   | First-customer move scripts, rehearsal on a production copy, legacy redirect |
| 20   | `m3/20-e2e`       | Playwright acceptance tests and screenshots                                  |
| 21   | `m3/21-docs`      | README, operations guide, runbooks                                           |
| 22   | `m3/22-release`   | Release notes, version 1.0.0                                                 |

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
