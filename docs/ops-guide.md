# Setting up a new customer portal

For operations staff. It takes about ten minutes. The screenshots show a new customer,
Initech Distribution, being set up at `initech.ourportaldomain.com`.

**Have ready:** the customer's name, their TMS customer code or codes, a logo (PNG, JPG or SVG
up to 1 MB), a brand color, their time zone, whether they may download invoices, and the email
address of the person who will be their admin.

## 1. Create the account

Sign in at `https://admin.ourportaldomain.com` with your company Google account (customers can
never sign in there). Under **Accounts**, choose **New account**.

<img src="images/ops-1-new-account.png" width="760" alt="New account form with a live preview of the portal header and sign-in page in purple">

- **Subdomain:** 3 to 30 lowercase letters, numbers and dashes. `www`, `admin`, `api`, `app`,
  `mail` and `status` are reserved. It **cannot be changed later**, so check the spelling.
- **Accent color:** used with white text for the header, buttons, links and emails. The preview
  updates as you type. A color with less than 4.5:1 contrast is refused:

  <img src="images/ops-1b-contrast.png" width="480" alt="A yellow accent color refused: contrast 1.42:1, at least 4.5:1 needed">

- **Time zone:** every time on the portal, in exports and in emails uses it.
- **Show invoices on the portal:** turn off if the customer should not download invoices. Rate
  confirmations are never shown to customers, whatever this setting.

## 2. Add the TMS codes

The new account opens on **TMS codes**. Type the code and press **Check**. Confirm the TMS
customer name and the number of loads picked up in the last 30 days, then **Add**.

<img src="images/ops-2-tms-check.png" width="760" alt="Check result: TMS customer Initech Distribution, 27 loads with pickup in the last 30 days">

- A code belongs to one account only. A code that is already on another account is refused.
- The first time a code is added, the next sync (every 10 minutes) also loads its last 90 days
  of shipments. The **History** column shows progress until it reads "Past shipments loaded".

## 3. Upload the logo

On **Settings**, choose **Upload logo** under the form. SVG files are cleaned of scripts, event
handlers and outside references before they are stored. The preview shows the result.

<img src="images/ops-3-settings.png" width="760" alt="Settings tab with the Initech logo in the portal header and sign-in preview">

## 4. Invite the customer's admin

On **Users**, enter their email and name, keep the role **Admin**, and choose
**Send invitation**. The email link works once and expires after 72 hours. **Resend
invitation** sends a fresh link. Once they have set a password, they can invite their own
colleagues from the portal's Team page.

<img src="images/ops-4-invite.png" width="760" alt="Invitation sent to pat.morgan@initech.example; the user is listed as Invited">

## 5. Set up alert emails (optional)

On **Alerts**, turn on **Picked up**, **Running late** or **Delivered**, and choose who gets
each one: people on the account and outside addresses such as a receiving desk. Customer admins
can change these themselves later.

<img src="images/ops-5-alerts.png" width="760" alt="Delivered alert on, sent to Pat Morgan and receiving@initech.example">

Emails carry the customer's logo and color, link to their own portal, and are sent once per
event per load. The delivered email links to the proof of delivery (the link works for 30
days). Only events after an alert is turned on are sent.

## 6. Check it from the customer's side

Open `https://initech.ourportaldomain.com`: the sign-in page shows the customer's branding.
The invited admin sees this page from their email, then their shipments:

<img src="images/ops-6-invitation.png" width="380" alt="Branded invitation page: Welcome to Initech Distribution tracking"> <img src="images/ops-7-portal.png" width="380" alt="Initech shipments list in the Initech colors">

The account is now on the accounts list, with its users, shipments in the last 30 days and
last customer sign-in. Every change is recorded on the account's **History** tab, which nobody
can edit.

<img src="images/ops-8-accounts.png" width="380" alt="Accounts list with Acme Foods, Globex Industrial and Initech Distribution"> <img src="images/ops-9-history.png" width="380" alt="History: account created, code added, logo uploaded, admin invited, alert turned on">

## Later changes

| Task                               | How                                                                                                                                                                                                                                 |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Move a TMS code to another account | Remove it here, then add it on the other account. Only loads that first appear after the move follow the code. Existing shipments stay where they are.                                                                              |
| Pause a customer                   | **Settings → Deactivate account**. Everyone is signed out at once, nobody can sign in, no emails are sent and the code stops syncing. The portal answers like an unknown address. Data is kept. **Reactivate** restores everything. |
| Replace the last admin             | Customers cannot remove their last active admin. Invite the new admin first, then deactivate or demote the old one here.                                                                                                            |
| Forgotten password                 | The customer uses **Forgot your password?** on the sign-in page, or you choose **Send password reset** on **Users**.                                                                                                                |

## When something looks wrong

| Symptom                           | Check                                                                                                                                     |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| "Portal not found"                | The subdomain's spelling, and that the account is active. A new account answers within a minute.                                          |
| No shipments                      | **TMS codes**: is a code added, and what does its History column say? The first sync runs within 10 minutes.                              |
| "Link not valid" on an invitation | It was used already or is older than 72 hours. Choose **Resend invitation**.                                                              |
| Alert emails not arriving         | Is the alert on, with recipients, and is the account active? Each event is emailed once per load, and only after the alert was turned on. |
| Customer cannot download invoices | **Settings → Show invoices on the portal**.                                                                                               |

Deployment and infrastructure are in [deployment.md](deployment.md); moving the first customer
from the old portal is in [cutover.md](cutover.md).
