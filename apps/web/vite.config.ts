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
    // The browsers Vite 6 built for. Vite 7's default would drop Safari 14 and 15 (older
    // iPhones and iPads) and Chrome and Edge before 107.
    target: ['es2020', 'edge88', 'firefox78', 'chrome87', 'safari14'],
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test-setup.ts'],
  },
});
