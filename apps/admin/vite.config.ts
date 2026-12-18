import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

/**
 * In development, open http://admin.localhost:5174. The proxy keeps the Host header, so the
 * API serves the admin routes (the admin host never sees customer routes).
 */
const apiTarget = process.env.API_URL ?? 'http://localhost:8080';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    host: true,
    allowedHosts: ['.localhost', '.portal.test'],
    proxy: {
      '/api': { target: apiTarget, changeOrigin: false, xfwd: true },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test-setup.ts'],
  },
});
