import { z } from 'zod';

/**
 * What the cutover script reads: one JSON file exported from the legacy single-customer
 * portal. See docs/cutover.md for the format and how to produce it.
 */
export const LEGACY_EXPORT_FORMAT = 'legacy-portal-export/v1';

const alert = z.object({
  enabled: z.boolean(),
  /** Email addresses. Those of portal users become user recipients; the rest stay outside. */
  recipients: z.array(z.string()).default([]),
});

export const legacyExportSchema = z.object({
  format: z.literal(LEGACY_EXPORT_FORMAT),
  exportedAt: z.coerce.date(),
  account: z.object({
    name: z.string().trim().min(1).max(100),
    slug: z.string(),
    accentColor: z.string(),
    timeZone: z.string(),
    invoicesEnabled: z.boolean(),
    tmsCodes: z.array(z.string()).min(1),
  }),
  users: z
    .array(
      z.object({
        email: z.string(),
        name: z.string().trim().max(100).nullish(),
        role: z.enum(['admin', 'user']),
        /** The bcrypt hash exactly as the legacy database stores it, or null if never set. */
        passwordHash: z.string().nullable(),
        active: z.boolean().default(true),
        lastSignInAt: z.coerce.date().nullish(),
      }),
    )
    .min(1),
  alerts: z
    .object({
      PICKED_UP: alert.optional(),
      LATE: alert.optional(),
      DELIVERED: alert.optional(),
    })
    .default({}),
});

export type LegacyExport = z.infer<typeof legacyExportSchema>;

/** Parses the export, with readable messages for anything malformed. */
export function parseLegacyExport(raw: unknown): LegacyExport {
  const parsed = legacyExportSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.') || '(file)'}: ${i.message}`);
    throw new Error(`The export file is not valid:\n  ${issues.join('\n  ')}`);
  }
  return parsed.data;
}

/** bcrypt in any of its common spellings ($2a$, $2b$ and PHP's $2y$). */
export const BCRYPT_HASH = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;
