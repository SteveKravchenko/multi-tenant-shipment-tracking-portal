import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

/**
 * In development, open http://<slug>.portal.localhost:5173 (browsers resolve *.localhost to
 * this machine). The proxy keeps the Host header so the API can tell which portal it is.
 */
const apiTarget = process.env.API_URL ?? 'http://localhost:8080';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    host: true,
    allowedHosts: ['.localhost', '.portal.test'],
    proxy: {
      '/api': { target: apiTarget, changeOrigin: false, xfwd: true },
      // Proof-of-delivery links in alert emails.
      '/pod': { target: apiTarget, changeOrigin: false, xfwd: true },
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
