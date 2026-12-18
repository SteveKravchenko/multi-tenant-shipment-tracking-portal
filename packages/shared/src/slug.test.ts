import { describe, expect, it } from 'vitest';
import { RESERVED_SLUGS, validateSlug } from './slug';

describe('validateSlug', () => {
  it.each(['acme', 'abc', 'acme-foods', 'plant-12', 'a1b', 'x'.repeat(30)])(
    'accepts %s',
    (slug) => {
      expect(validateSlug(slug)).toEqual({ ok: true });
    },
  );

  it.each([
    ['ab', 'too short'],
    ['x'.repeat(31), 'too long'],
    ['Acme', 'uppercase'],
    ['acme_foods', 'underscore'],
    ['acme.foods', 'dot'],
    ['acmé', 'non-ascii'],
    ['-acme', 'leading hyphen'],
    ['acme-', 'trailing hyphen'],
    [' acme', 'whitespace'],
  ])('rejects %s (%s)', (slug) => {
    expect(validateSlug(slug).ok).toBe(false);
  });

  it('rejects every reserved slug', () => {
    expect(RESERVED_SLUGS).toEqual(['www', 'admin', 'api', 'app', 'mail', 'status']);
    for (const slug of RESERVED_SLUGS) {
      const result = validateSlug(slug);
      expect(result.ok).toBe(false);
    }
  });
});
