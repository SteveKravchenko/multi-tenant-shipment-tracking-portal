import { defineConfig, devices } from '@playwright/test';

/**
 * Runs against a running stack: the container stack in CI (docker compose, port 8080), or a
 * development stack. Portals are <slug>.localhost and the admin site admin.localhost, which
 * Chromium resolves to this machine.
 *
 *   E2E_PORT       port the API (with the built web and admin apps) listens on (8080)
 *   E2E_MAIL_LOG   command that prints the API log, where development emails are written
 *                  (default: docker compose logs --no-color api)
 */
export default defineConfig({
  testDir: './tests',
  // The tests share one database and change it (for example deactivating an account).
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  outputDir: 'test-results',
  use: {
    ...devices['Desktop Chrome'],
    viewport: { width: 1280, height: 860 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
});
