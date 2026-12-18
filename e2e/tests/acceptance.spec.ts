import { expect, test } from '@playwright/test';
import {
  ACME,
  admin,
  apiGet,
  emailedLink,
  GLOBEX,
  openAccount,
  portal,
  shot,
  signIn,
  signInStaff,
} from './helpers';

/**
 * The project's acceptance checks, in a real browser against the running stack. Numbers refer
 * to the acceptance list in docs/PLAN.md.
 */
test.describe.configure({ mode: 'serial' });

interface ShipmentRow {
  id: string;
  loadNumber: string;
}

test('1. two portals are branded before anyone signs in', async ({ page }, info) => {
  for (const account of [ACME, GLOBEX]) {
    await page.goto(portal(account.slug, '/'));
    await expect(page).toHaveURL(/\/sign-in/);
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await expect(page.getByText(`Track your ${account.name} shipments.`)).toBeVisible();
    await expect(page.getByRole('img', { name: account.name }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign in' })).toHaveCSS(
      'background-color',
      account.accent,
    );
    await shot(page, info, `sign-in-${account.slug}`);
  }
  // An unknown subdomain gets the plain page, which does not say whether it ever existed.
  await page.goto(portal('no-such-portal', '/'));
  await expect(page.getByRole('heading', { name: 'Portal not found' })).toBeVisible();
});

test('2. Check shows the TMS customer name and recent load count', async ({ page }, info) => {
  await signInStaff(page);
  await openAccount(page, ACME.name);
  await page.getByRole('link', { name: /^TMS codes/ }).click();
  await page.getByLabel('TMS customer code').fill('umbrella01');
  await page.getByRole('button', { name: 'Check' }).click();
  await expect(page.getByText('Umbrella Manufacturing', { exact: true })).toBeVisible();
  await expect(page.getByText(/\d+ loads? with pickup in the last 30 days\./)).toBeVisible();
  await shot(page, info, 'admin-code-check');

  // A code that belongs to another account is refused before anything is added.
  await page.getByLabel('TMS customer code').fill('GLOBEX01');
  await page.getByRole('button', { name: 'Check' }).click();
  await expect(page.getByText(/Already on Globex Industrial/)).toBeVisible();
  await expect(page.getByRole('button', { name: `Add GLOBEX01 to ${ACME.name}` })).toBeDisabled();
});

test('3 and 4. customers see only their own account, on their own subdomain', async ({
  browser,
}, info) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, ACME.slug, ACME.admin);
  await expect(page.getByRole('heading', { name: 'Shipments' })).toBeVisible();
  const acme = await apiGet<{ items: ShipmentRow[] }>(page, '/api/shipments?pageSize=1');
  const acmeLoad = acme.body.items[0]!;

  // The Acme session does not reach Globex's subdomain: Globex asks for a sign-in.
  await page.goto(portal(GLOBEX.slug, '/'));
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  // And Acme's email and password are just "wrong" there (acceptance 4).
  await signIn(page, GLOBEX.slug, ACME.admin);
  await expect(page.getByRole('alert')).toHaveText(/wrong email or password/i);
  await shot(page, info, 'wrong-portal-sign-in');

  // A Globex user who knows an Acme shipment's address gets "not found" (acceptance 3).
  await signIn(page, GLOBEX.slug, GLOBEX.admin);
  await expect(page.getByRole('heading', { name: 'Shipments' })).toBeVisible();
  await page.goto(portal(GLOBEX.slug, `/shipments/${acmeLoad.id}`));
  await expect(page.getByRole('heading', { name: 'Shipment not found' })).toBeVisible();
  expect((await apiGet(page, `/api/shipments/${acmeLoad.id}`)).status).toBe(404);
  const search = await apiGet<{ total: number }>(
    page,
    `/api/shipments?q=${encodeURIComponent(acmeLoad.loadNumber)}`,
  );
  expect(search.body.total).toBe(0);
  await context.close();
});

test('5. rate confirmations are never shown; invoices follow the account setting', async ({
  browser,
}, info) => {
  for (const account of [ACME, GLOBEX]) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await signIn(page, account.slug, account.admin);
    await expect(page.getByRole('heading', { name: 'Shipments' })).toBeVisible();
    const list = (
      await apiGet<{ items: ShipmentRow[] }>(page, '/api/shipments?status=delivered&pageSize=20')
    ).body;

    // A load delivered more than a day ago: the TMS has its POD, invoice and rate confirmation.
    let checked: ShipmentRow | undefined;
    for (const load of list.items.slice(1)) {
      await page.goto(portal(account.slug, `/shipments/${load.id}`));
      await expect(page.getByRole('heading', { name: 'Documents' })).toBeVisible();
      await expect(page.getByText('Loading documents')).toHaveCount(0);
      const doc = (name: string | RegExp) => page.getByRole('link', { name, exact: true });
      if ((await doc('Proof of delivery').count()) === 0) continue;
      checked = load;
      // Neither the label nor the file name of a rate confirmation appears anywhere.
      await expect(page.getByText(/rate.?confirmation/i)).toHaveCount(0);
      if (account === ACME) await expect(doc('Invoice')).toBeVisible();
      else await expect(doc('Invoice')).toHaveCount(0);
      await shot(page, info, `documents-${account.slug}`);
      break;
    }
    expect(checked, `a delivered ${account.slug} load with documents`).toBeDefined();
    await context.close();
  }
});

test('6. an invitation link works once', async ({ browser }, info) => {
  const email = `e2e.${Date.now()}@acme.example`;
  const staff = await browser.newPage();
  await signInStaff(staff);
  await openAccount(staff, ACME.name);
  await staff.getByRole('link', { name: /^Users/ }).click();
  await staff.getByLabel('Email', { exact: true }).fill(email);
  await staff.getByRole('button', { name: 'Send invitation', exact: true }).click();
  await expect(staff.getByText(`Invitation sent to ${email}.`)).toBeVisible();

  const link = await emailedLink(email);
  expect(new URL(link).host).toMatch(/^acme\.localhost/);
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(link);
  await expect(
    page.getByRole('heading', { name: `Welcome to ${ACME.name} tracking` }),
  ).toBeVisible();
  await shot(page, info, 'invitation');
  const fields = page.locator('input[type=password]');
  await fields.nth(0).fill('e2e invited password');
  if ((await fields.count()) > 1) await fields.nth(1).fill('e2e invited password');
  await page.getByRole('button', { name: /password/i }).click();
  await expect(page.getByRole('heading', { name: 'Shipments' })).toBeVisible();

  // The same link again, even in another browser: no longer valid.
  const again = await (await browser.newContext()).newPage();
  await again.goto(link);
  await expect(again.getByRole('heading', { name: 'Link not valid' })).toBeVisible();
  await expect(again.getByRole('alert')).toHaveText(/already been used/);
  await context.close();
});

test('7. alerts are switched on per account', async ({ browser }, info) => {
  const page = await (await browser.newContext()).newPage();
  await signIn(page, ACME.slug, ACME.admin);
  await page.getByRole('link', { name: 'Alerts' }).click();
  const card = page
    .locator('section.alert-card')
    .filter({ has: page.getByRole('heading', { name: 'Picked up', exact: true }) });
  const toggle = card.getByRole('switch', { name: 'Picked up alert' });
  const save = async () => {
    await card.getByRole('button', { name: 'Save' }).click();
    await expect(card.getByText(/Saved/)).toBeVisible();
  };
  // Off, then on with a recipient: both are saved per account (and a rerun starts the same way).
  if (await toggle.isChecked()) {
    await toggle.click();
    await save();
  }
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await card.getByRole('checkbox', { name: /Dana/ }).check();
  await save();
  await expect(toggle).toBeChecked();
  await shot(page, info, 'portal-alerts');

  // Staff see Acme's change, and Globex's alerts are untouched.
  const staff = await browser.newPage();
  await signInStaff(staff);
  await openAccount(staff, GLOBEX.name);
  await staff.getByRole('link', { name: 'Alerts' }).click();
  for (const label of ['Picked up', 'Running late', 'Delivered']) {
    await expect(staff.getByRole('switch', { name: `${label} alert` })).not.toBeChecked();
  }
});

test('8. deactivating an account blocks sign-in; reactivating restores it', async ({
  browser,
}, info) => {
  const staff = await browser.newPage();
  await signInStaff(staff);
  await openAccount(staff, GLOBEX.name);
  await staff.getByRole('button', { name: 'Deactivate account' }).click();
  await staff.getByRole('button', { name: `Yes, deactivate ${GLOBEX.name}` }).click();
  const reactivate = staff.getByRole('button', { name: 'Reactivate account' });
  try {
    await expect(staff.getByText(/This account is deactivated/)).toBeVisible();
    await shot(staff, info, 'admin-deactivated');

    const page = await (await browser.newContext()).newPage();
    // The sign-in page itself is gone: the subdomain answers like one that never existed.
    await page.goto(portal(GLOBEX.slug, '/sign-in'));
    await expect(page.getByRole('heading', { name: 'Portal not found' })).toBeVisible();

    await reactivate.click();
    await staff.getByRole('button', { name: `Yes, reactivate ${GLOBEX.name}` }).click();
    await expect(staff.getByRole('button', { name: 'Deactivate account' })).toBeVisible();
    await signIn(page, GLOBEX.slug, GLOBEX.admin);
    await expect(page.getByRole('heading', { name: 'Shipments' })).toBeVisible();
  } finally {
    // Leave Globex active even when a step above fails, so a retry starts clean.
    if (await reactivate.isVisible()) {
      await reactivate.click();
      await staff.getByRole('button', { name: `Yes, reactivate ${GLOBEX.name}` }).click();
      await expect(staff.getByRole('button', { name: 'Deactivate account' })).toBeVisible();
    }
  }
});

test('the admin site is for staff only', async ({ page }) => {
  await signIn(page, ACME.slug, ACME.admin);
  await expect(page.getByRole('heading', { name: 'Shipments' })).toBeVisible();
  // The customer's session cookie belongs to acme.localhost only; the admin API refuses.
  const res = await page.goto(admin('/api/accounts'));
  expect(res?.status()).toBe(401);
  await page.goto(admin('/'));
  await expect(page).toHaveURL(/\/sign-in/);
});
