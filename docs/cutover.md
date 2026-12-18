# Moving the first customer (cutover runbook)

The first customer moves from the legacy single-customer portal to its own subdomain on the
new portal. Its users keep their passwords, its alert recipients carry over, and the old
address redirects to the new one, path included, for six months.

Everything is done with one script, `cutover`, that ships in the application image
(`node dist/cutover.js`, source in [`apps/api/scripts/cutover.ts`](../apps/api/scripts/cutover.ts)).
CI rehearses the whole move on every push with the image it builds
([`deploy/cutover-rehearsal.sh`](../deploy/cutover-rehearsal.sh)).

| Command                                                    | What it does                                                                      |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `check --file export.json`                                 | Validates the export against the database and the TMS. Writes nothing.            |
| `import --file export.json [--logo logo.png] [--dry-run]`  | Creates the account, codes, users and alert recipients in one transaction.        |
| `status --slug <subdomain>`                                | History load progress of the codes, number of users and loads, alert state.       |
| `enable-alerts --file export.json [--force]`               | Turns on the alerts that were on in the legacy portal, for events from now on.    |
| `verify --file export.json`                                | Compares the database with the export: users, roles, password hashes, recipients. |
| `verify-redirect --from <old origin> --to <portal origin>` | Checks that the old address answers 301 to the same path on the new portal.       |

`import` refuses to run if `check` finds any problem, and a second `import` of the same
customer is refused. Nothing in the script sends email.

## 1. The export file

One JSON file, produced from the legacy portal's database:

```json
{
  "format": "legacy-portal-export/v1",
  "exportedAt": "2027-01-09T05:00:00Z",
  "account": {
    "name": "Buckeye Appliance Co.",
    "slug": "buckeye",
    "accentColor": "#1d4ed8",
    "timeZone": "America/New_York",
    "invoicesEnabled": true,
    "tmsCodes": ["FIRST01"]
  },
  "users": [
    {
      "email": "jordan.price@buckeye-appliance.example",
      "name": "Jordan Price",
      "role": "admin",
      "passwordHash": "$2b$10$U5p1Z.QDEy.A6lQlOag4zu.YklWNzVkFrIAyUyZ/IIruiWDNGPh.G",
      "active": true,
      "lastSignInAt": "2027-01-08T15:00:00Z"
    }
  ],
  "alerts": {
    "PICKED_UP": { "enabled": true, "recipients": ["jordan.price@buckeye-appliance.example"] },
    "LATE": { "enabled": true, "recipients": ["dispatch@buckeye-appliance.example"] },
    "DELIVERED": { "enabled": true, "recipients": ["receiving@buckeye-appliance.example"] }
  }
}
```

- **`passwordHash`** is the bcrypt hash exactly as the legacy database stores it (`$2a$`,
  `$2b$` and `$2y$` all work). It is copied byte for byte, which is why users keep their
  passwords. `null` means the user never set one: they are imported as invited, and staff send
  them an invitation from the admin dashboard after the move.
- **`role`**: `admin` (manages users and alerts) or `user`. At least one active admin with a
  password is required. Pick the customer's admins with them before the move.
- **`active: false`** users are imported deactivated (they cannot sign in; staff can
  reactivate them later with their old password).
- **`alerts`**: the legacy portal's hard-coded recipients. Addresses of portal users become
  user recipients; any other address stays an outside address.
- **`slug`, `accentColor`, `timeZone`, `invoicesEnabled`**: agree on them with the customer.
  The same rules as the admin form apply (3–30 characters, not reserved, contrast at least
  4.5:1 with white).

[`deploy/cutover-example/export.json`](../deploy/cutover-example/export.json) is a complete
example (fake users; it is what the CI rehearsal imports).

Write the export query against the legacy database. For a typical `users` table it looks like
this; adjust table and column names to the legacy schema:

```sql
SELECT json_build_object(
  'email', email, 'name', full_name,
  'role', CASE WHEN is_admin THEN 'admin' ELSE 'user' END,
  'passwordHash', password_hash, 'active', NOT disabled, 'lastSignInAt', last_login_at)
FROM users ORDER BY email;
```

The file contains password hashes: keep it out of email and chat, and delete every copy when
the move is done.

## 2. Rehearsal on a production copy (a week before)

Run the move against copies of both databases, never the real ones:

1. **Legacy copy.** Restore the legacy database's latest backup to a scratch database and
   run the export query there. Count the users (about 40) and compare with the legacy admin
   screen.
2. **Portal copy.** Restore the latest snapshot of the production portal database to a
   temporary instance:

   ```bash
   aws rds restore-db-instance-from-db-snapshot --db-instance-identifier portal-cutover-rehearsal \
     --db-snapshot-identifier <latest production snapshot> --db-subnet-group-name <portal-production subnet group> \
     --vpc-security-group-ids <database security group> --no-multi-az --db-instance-class db.t4g.small
   ```

3. On the production app host (`aws ssm start-session --target <app_instance_id>`), run the
   script against the copy, from the running image:

   ```bash
   COPY_URL='postgresql://<user>:<password>@<rehearsal endpoint>:5432/portal?sslmode=require'
   run() { sudo docker run --rm --env-file /opt/portal/app.env -e DATABASE_URL="$COPY_URL" \
     -v "$PWD:/cutover:ro" "$(cat /opt/portal/current-image)" node dist/cutover.js "$@"; }
   run check  --file /cutover/export.json
   run import --file /cutover/export.json
   run verify --file /cutover/export.json
   ```

4. Start a second API container against the copy on another port and sign in with one
   account whose password you know (the legacy portal's internal test user, or one whose
   password was set to a known value in the legacy copy only). Fix anything `check` or
   `verify` reports in the export, and repeat until both are clean.
5. Delete the temporary instance and the export copies:
   `aws rds delete-db-instance --db-instance-identifier portal-cutover-rehearsal --skip-final-snapshot`.

## 3. Move day

Pick a quiet time (early morning). Allow one hour.

1. **Freeze the legacy portal's user changes** (no new users or password changes from now
   on) and produce the final export.
2. **Import.** Copy the export (and the logo, if any) to the app host, then:

   ```bash
   sudo docker cp export.json portal-api:/tmp/export.json
   sudo docker cp logo.png portal-api:/tmp/logo.png
   sudo docker exec portal-api node dist/cutover.js check  --file /tmp/export.json
   sudo docker exec portal-api node dist/cutover.js import --file /tmp/export.json --logo /tmp/logo.png
   sudo docker exec portal-api node dist/cutover.js verify --file /tmp/export.json
   ```

   The portal answers at `https://<slug>.<base domain>` within a minute. Its alerts are off.

3. **Wait for the history load.** The worker loads 90 days of the code's loads on its next
   runs. Repeat until `historyLoaded` is `true`:

   ```bash
   sudo docker exec portal-api node dist/cutover.js status --slug buckeye
   ```

4. **Switch alerts over.** Turn off email sending in the legacy portal, then right away:

   ```bash
   sudo docker exec portal-api node dist/cutover.js enable-alerts --file /tmp/export.json
   ```

   Only events from this moment are emailed, so nothing the legacy portal already sent is sent
   again, including loads that were already late.

5. **Redirect the old address.** In `infra/terraform/envs/production/terraform.tfvars`:

   ```hcl
   legacy_hostnames = ["tracking.oldbroker.com"]
   app_config = {
     LEGACY_HOSTS          = "tracking.oldbroker.com"
     LEGACY_REDIRECT_SLUG  = "buckeye"
     LEGACY_REDIRECT_UNTIL = "<move day + 6 months, e.g. 2027-07-10T00:00:00Z>"
   }
   ```

   `terraform apply` issues a certificate for the old hostname, attaches it to the load
   balancer and points its DNS record at it; then run the _Deploy_ workflow so the app reads
   the new settings. When the DNS change has spread (minutes, up to the old record's TTL):

   ```bash
   sudo docker exec portal-api node dist/cutover.js verify-redirect \
     --from https://tracking.oldbroker.com --to https://buckeye.ourportaldomain.com
   ```

   Bookmarked shipment links keep working: `/shipments/<load number>` on the new portal opens
   that load (for this account only).

6. **Tell the customer**: new address, same passwords, and that the old address forwards for
   six months. Send invitations to users who never set a password. Delete the export copies:
   `sudo docker exec portal-api rm /tmp/export.json /tmp/logo.png`.

## Rollback

- **Before the DNS change:** deactivate the new account in the admin dashboard (sign-ins,
  emails and syncing stop; data is kept) and turn email sending back on in the legacy portal.
- **After the DNS change:** remove `legacy_hostnames` and the `LEGACY_*` settings, point the
  old DNS record back at the legacy portal, then do the step above.

## Six months later

From `LEGACY_REDIRECT_UNTIL` on, the old address shows the plain "Portal not found" page with
the main phone number, automatically. Remove `legacy_hostnames` and the `LEGACY_*` settings
in the next infrastructure change, and retire the legacy portal.
