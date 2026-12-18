import { randomBytes } from 'node:crypto';
import { type ObjectStore } from '../storage/object-store';
import { type LogoType, prepareLogo } from './logo';

const EXTENSION: Record<LogoType, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/svg+xml': 'svg',
};

/** Validates (and for SVG, sanitizes) an upload and stores it under a fresh key. */
export async function storeLogo(
  storage: ObjectStore,
  accountId: string,
  upload: Buffer,
): Promise<{ key: string; contentType: LogoType }> {
  const { body, contentType } = prepareLogo(upload);
  const key = `logos/${accountId}/${Date.now()}-${randomBytes(4).toString('hex')}.${EXTENSION[contentType]}`;
  await storage.put(key, body, contentType);
  return { key, contentType };
}

/** Headers for serving a stored logo, whatever its type. */
export const LOGO_HEADERS: Record<string, string> = {
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox",
  'X-Content-Type-Options': 'nosniff',
  // Email clients load the logo from other origins.
  'Cross-Origin-Resource-Policy': 'cross-origin',
};

export const LOGO_TYPES = new Set<string>(Object.keys(EXTENSION));
