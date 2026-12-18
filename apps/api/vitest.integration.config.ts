import { defineConfig } from 'vitest/config';

/**
 * Integration tests run against a real PostgreSQL database that the global setup creates
 * from scratch and migrates with the same migrations production uses.
 */
export default defineConfig({
  test: {
    include: ['src/**/*.int.test.ts', 'test/**/*.int.test.ts', 'scripts/**/*.int.test.ts'],
    environment: 'node',
    globalSetup: ['./test/global-setup.ts'],
    setupFiles: ['./test/setup-env.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
