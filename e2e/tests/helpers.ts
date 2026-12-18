import { execSync } from 'node:child_process';
import { expect, type Page, type TestInfo } from '@playwright/test';

export const PORT = process.env.E2E_PORT ?? '8080';
export const portal = (slug: string, path = '/') => `http://${slug}.localhost:${PORT}${path}`;
export const admin = (path = '/') => `http://admin.localhost:${PORT}${path}`;

/** Demo data from apps/api/scripts/seed-dev.ts. */
export const DEMO_PASSWORD = 'tracking-demo-1';
export const ACME = {
  slug: 'acme',
  name: 'Acme Foods',
  accent: 'rgb(15, 118, 110)',
  admin: 'dana.admin@acme.example',
  user: 'sam.user@acme.example',
};
export const GLOBEX = {
  slug: 'globex',
  name: 'Globex Industrial',
  accent: 'rgb(159, 18, 57)',
  admin: 'lee.admin@globex.example',
};

export async function signIn(page: Page, slug: string, email: string, password = DEMO_PASSWORD) {
  await page.goto(portal(slug, '/sign-in'));
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

export async function signInStaff(page: Page) {
  await page.goto(admin('/sign-in'));
  await page.getByLabel('Staff email').fill('e2e.ops@northbound.example');
  await page.getByRole('button', { name: 'Sign in without Google' }).click();
  await expect(page.getByRole('heading', { name: 'Customer accounts' })).toBeVisible();
}

export async function openAccount(page: Page, name: string) {
  await page.goto(admin('/'));
  await page.getByRole('link', { name, exact: true }).click();
  // The heading also carries the status pill ("Acme Foods Active").
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  await expect(
    page.getByRole('heading', { level: 1, name: new RegExp(`^${escaped}`) }),
  ).toBeVisible();
}

/** A full-page screenshot attached to the test report (and kept as a CI artifact). */
export async function shot(page: Page, info: TestInfo, name: string) {
  await info.attach(name, {
    body: await page.screenshot({ fullPage: true }),
    contentType: 'image/png',
  });
}

/**
 * The latest set-password link emailed to `email`. Development and CI write emails to the API
 * log instead of sending them.
 */
export async function emailedLink(email: string): Promise<string> {
  const command = process.env.E2E_MAIL_LOG ?? 'docker compose logs --no-color api';
  for (let attempt = 0; attempt < 20; attempt++) {
    const log = execSync(command, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const lines = log.split('\n').filter((l) => l.includes(email) && l.includes('set-password'));
    const match = lines.at(-1)?.match(/https?:\/\/[^\s"\\]+\/set-password#token=[A-Za-z0-9_%-]+/);
    if (match) return match[0];
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`No set-password email for ${email} in the API log`);
}

/**
 * GET from the API of the page's current portal, from inside the browser (same cookies, and
 * Chromium resolves *.localhost; Node does not).
 */
export async function apiGet<T = unknown>(
  page: Page,
  path: string,
): Promise<{ status: number; body: T }> {
  return page.evaluate(async (p) => {
    const res = await fetch(p, { headers: { Accept: 'application/json' } });
    return { status: res.status, body: await res.json().catch(() => null) };
  }, path);
}
