import fs from 'node:fs';
import path from 'node:path';
import express, { type RequestHandler, Router } from 'express';

/**
 * Serves a built single-page app: fingerprinted assets with long caching, and index.html
 * (never cached) for every other GET so client-side routes such as /shipments/:id work on
 * reload and from bookmarks.
 */
export function spa(distDir: string | undefined, appName: string): Router {
  const router = Router();
  if (!distDir || !fs.existsSync(path.join(distDir, 'index.html'))) {
    const missing: RequestHandler = (_req, res) => {
      res
        .status(503)
        .type('text')
        .send(`The ${appName} app is not built. In development, open the Vite dev server.`);
    };
    router.get(/.*/, missing);
    return router;
  }

  router.use(
    '/assets',
    express.static(path.join(distDir, 'assets'), {
      immutable: true,
      maxAge: '365d',
      index: false,
      fallthrough: false,
    }),
  );
  router.use(express.static(distDir, { index: false, maxAge: '1h' }));
  const indexHtml = path.join(distDir, 'index.html');
  router.get(/.*/, (_req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.sendFile(indexHtml);
  });
  return router;
}
