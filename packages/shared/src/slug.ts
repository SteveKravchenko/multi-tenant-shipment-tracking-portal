/**
 * Account slug rules.
 *
 * A slug becomes the account's subdomain (acme.ourportaldomain.com), so on top of the
 * business rules (3-30 lowercase letters, digits or hyphens, unique, not reserved) it must
 * also be a valid DNS label: it cannot start or end with a hyphen.
 */
export const SLUG_MIN_LENGTH = 3;
export const SLUG_MAX_LENGTH = 30;

/** Subdomains we use ourselves or may use later. Never available as customer slugs. */
export const RESERVED_SLUGS: readonly string[] = ['www', 'admin', 'api', 'app', 'mail', 'status'];

const SLUG_CHARS = /^[a-z0-9-]+$/;

export type SlugValidation = { ok: true } | { ok: false; reason: string };

export function validateSlug(input: string): SlugValidation {
  const slug = input;
  if (slug.length < SLUG_MIN_LENGTH || slug.length > SLUG_MAX_LENGTH) {
    return {
      ok: false,
      reason: `Use ${SLUG_MIN_LENGTH} to ${SLUG_MAX_LENGTH} characters.`,
    };
  }
  if (!SLUG_CHARS.test(slug)) {
    return { ok: false, reason: 'Use only lowercase letters, digits and hyphens.' };
  }
  if (slug.startsWith('-') || slug.endsWith('-')) {
    return { ok: false, reason: 'A subdomain cannot start or end with a hyphen.' };
  }
  if (RESERVED_SLUGS.includes(slug)) {
    return { ok: false, reason: `"${slug}" is reserved.` };
  }
  return { ok: true };
}

export function isValidSlug(input: string): boolean {
  return validateSlug(input).ok;
}
