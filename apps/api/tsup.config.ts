import { defineConfig } from 'tsup';

/** Bundles the API and worker. Workspace packages are bundled; npm packages stay external. */
export default defineConfig({
  entry: {
    server: 'src/server.ts',
    worker: 'src/worker.ts',
    'seed-dev': 'scripts/seed-dev.ts',
    cutover: 'scripts/cutover.ts',
  },
  format: ['esm'],
  platform: 'node',
  target: 'node24',
  outDir: 'dist',
  sourcemap: true,
  clean: true,
  noExternal: [/^@portal\//],
  banner: {
    // Some CommonJS dependencies use require() inside an ES module bundle.
    js: "import { createRequire as __createRequire } from 'module'; const require = __createRequire(import.meta.url);",
  },
});
