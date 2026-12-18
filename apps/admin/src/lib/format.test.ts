import { describe, expect, it } from 'vitest';
import { validateSlug } from '@portal/shared';
import { plural, suggestSlug } from './format';

describe('suggestSlug', () => {
  it.each([
    ['Acme Foods, Inc.', 'acme-foods-inc'],
    ['  Globex  ', 'globex'],
    ['Smith & Sons Logistics', 'smith-and-sons-logistics'],
    ['Café Déjà Vu', 'cafe-deja-vu'],
    ['A very long customer name that keeps on going', 'a-very-long-customer-name-that'],
    ['Name ending at the limit with a dash-', 'name-ending-at-the-limit-with'],
  ])('%s → %s', (name, slug) => {
    expect(suggestSlug(name)).toBe(slug);
    expect(validateSlug(slug).ok).toBe(true);
  });
});

describe('plural', () => {
  it('counts', () => {
    expect(plural(1, 'load')).toBe('1 load');
    expect(plural(1200, 'load')).toBe('1,200 loads');
  });
});
