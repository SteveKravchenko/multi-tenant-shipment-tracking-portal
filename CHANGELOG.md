# Release notes

## Unreleased

### Changed

- **Node.js 24 LTS.** The runtime image (`node:24-bookworm-slim`), CI and local development
  move from Node 20 to Node 24, which has security support until April 2028. Node 20 reached
  end of life in April 2026 and no longer gets security fixes. The API bundle targets Node 24
  and the Node type definitions match it.
- **Install-script policy.** `allowScripts` in `package.json` names the dependencies that may
  run install scripts (Prisma and esbuild). npm 11, which comes with Node 24, reports any other
  dependency that has one, so a new install script is reviewed before it is approved.
- **tsup 9 and Vitest 5.** The API bundler and the test runner move to their current major
  versions. The API bundles are identical to tsup 8's, and every unit and integration test
  passes unchanged. The npm overrides that pinned tsup's esbuild and Vitest's Vite are no
  longer needed and are removed, and `@types/node` 24 is the one version across workspaces.
- **Prisma 7.** Prisma ORM 7.10.1 talks to PostgreSQL through node-postgres
  (`@prisma/adapter-pg`) instead of its Rust query engine. The client is generated into
  `apps/api/src/generated` (not committed) by the scripts that need it and bundled into
  `dist`. The CLI's settings are in `apps/api/prisma.config.ts`, and the CLI no longer reads
  `.env` files. Migrations still run with `prisma migrate deploy` from the same image, which
  grows by about 135 MB because the Prisma 7 CLI also ships Prisma Studio and an embedded
  database for `prisma dev`.
- **`sslmode` in `DATABASE_URL`** now means exactly one of three things. `require` is
  encrypted without checking the certificate, as before; it is what `deploy.sh` writes for
  RDS. `verify-full` also checks the certificate (give Node the RDS CA bundle with
  `NODE_EXTRA_CA_CERTS`). No `sslmode` means no TLS, where Prisma 6 tried TLS first, so the
  cutover rehearsal URL in [docs/cutover.md](docs/cutover.md) now ends in `?sslmode=require`.
  Any other value stops the app at startup.
- **Connection pool.** Each process keeps up to 10 connections and a query waits up to
  10 seconds for one. A connection that fails while idle is logged and replaced.
- **React 19.** The customer portal and the admin dashboard run on React 19.3. Each app's
  JavaScript grows by about 22 KB gzipped, which is React 19's own size. The apps now build
  with Vite 7 and `@vitejs/plugin-react` 5, the Vite the tests already used, and still target
  the browsers they supported before (Chrome 87, Edge 88, Firefox 78 and Safari 14 or later).

## 1.0.0 (2026-12-18)

The single-customer tracking portal becomes a multi-tenant one: one codebase, one database and
one deployment, with a branded portal per customer at its own subdomain and an admin
dashboard for staff. All three milestones are complete; [docs/PLAN.md](docs/PLAN.md) maps each
pull request and each acceptance check to its tests.

### Customer portals

- Each account has a name, an immutable subdomain (3 to 30 of `a-z`, `0-9` and `-`; `www`,
  `admin`, `api`, `app`, `mail` and `status` are reserved), a logo (PNG, JPG or sanitized SVG
  up to 1 MB), an accent color with a 4.5:1 contrast check, a time zone, an invoice setting
  and an active or inactive status.
- The sign-in page is branded before sign-in. An unknown or inactive subdomain shows a plain
  "Portal not found" page with the main phone number and does not reveal whether it existed.
- Shipments list, search, CSV export, timeline and documents (BOL, POD, and invoices when
  allowed), with every time in the account's time zone. Rate confirmations are never shown.

### Data separation

- Each TMS code belongs to exactly one account, enforced in the database. Sync pulls every
  code on an active account; a code seen for the first time gets a 90-day backfill.
- A shipment's account is stamped when it is first synced; when a code moves, only new loads
  follow it.
- Every customer query filters by account, and PostgreSQL row-level security filters again.
  Another account's shipment, document or timeline answers 404.
- A user belongs to one account. Signing in at another subdomain gives the usual "wrong email
  or password". Session cookies are host-only (`__Host-`), so a session never reaches another
  subdomain.

### Admin dashboard and roles

- Google sign-in limited to the company Workspace domain; customer sessions get 401.
- Accounts list with users, shipments in the last 30 days and last customer sign-in,
  searchable. Account form with a live preview of the header and a button in the chosen
  color.
- TMS codes with a **Check** that shows the TMS customer name and 30-day load count.
- Users: invite as admin or user, resend, deactivate. Invitations reuse the password email;
  links work once and expire after 72 hours. Customers cannot remove their last active admin;
  staff can.
- Deactivating an account signs everyone out, blocks sign-ins, stops emails and stops syncing.
  Data is kept, and reactivation restores everything.
- An append-only change history that nobody can edit.

### Alerts

- Picked up, running late and delivered alerts per account, each on or off with its own
  recipients (account users or outside addresses).
- Branded emails through Amazon SES that link to the account's own portal, sent once per
  event per load. The delivered email carries a proof-of-delivery link valid for 30 days.

### First-customer move

- `node dist/cutover.js` checks, imports (with a dry run), verifies and enables alerts for the
  current customer, keeping their users' existing bcrypt passwords.
- The old address redirects to the customer's subdomain for six months, keeping the path, and
  old load-number links still open the right shipment.
- A full rehearsal (`deploy/cutover-rehearsal.sh`) runs in CI against the container stack.

### Engineering

- CI on every push: lint, typecheck and unit tests; integration tests on PostgreSQL 15 with a
  migration drift check and the isolation suite; the production build; the container stack
  with a smoke test, the cutover rehearsal and Playwright browser acceptance tests; Terraform
  and shell-script checks.
- Terraform for AWS (wildcard Route 53 record and ACM certificate on the ALB, staging and
  production), and a deploy workflow that rolls out through SSM.
- `npm audit` reports no vulnerabilities; Dependabot raises grouped updates.

### Before going live

These steps need access this repository does not have, so they are not done yet:

1. **Connect the real TMS.** The repository did not include the old portal's code, so
   `apps/api/src/tms` implements an assumed REST contract, mirrored by `apps/tms-sandbox`. Put
   the existing API client, status mapping and ETA logic behind the `TmsApi` interface in
   `apps/api/src/tms/types.ts` unchanged, then run the sync tests against it.
2. **Create the infrastructure** with Terraform and the GitHub environments, as in
   [docs/deployment.md](docs/deployment.md) (one-time setup). Nothing has been applied to AWS
   yet.
3. **Email and sign-in.** Verify the sending domain in SES and request production access.
   Create the Google OAuth client for the Workspace domain.
4. **Move the first customer.** Export the old portal's account, users and alert settings in
   the `legacy-portal-export/v1` format (the format is defined here; the export query must be
   written against the old database). Rehearse on a production copy, then follow move day in
   [docs/cutover.md](docs/cutover.md).

### Planned upgrades

Dependabot proposed these major versions on its first run. Each needs code changes, so they
were closed for this release and are left for a planned upgrade:

- **Vite 8** with `@vitejs/plugin-react` 6, which requires it. Vite 8 bundles with Rolldown
  instead of esbuild and Rollup, so it is a build change of its own. (Node 24, tsup 9,
  Vitest 5, Prisma 7 and React 19 are done; see Unreleased.)
