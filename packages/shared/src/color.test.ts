import { describe, expect, it } from 'vitest';
import { contrastRatio, contrastWithWhite, normalizeHexColor, validateAccentColor } from './color';

describe('color contrast', () => {
  it('matches WCAG reference values', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 5);
    // #767676 is the classic "just passes 4.5:1 on white" gray.
    expect(contrastWithWhite('#767676')).toBeGreaterThanOrEqual(4.5);
    expect(contrastWithWhite('#777777')).toBeLessThan(4.5);
  });

  it('normalizes short and upper-case hex', () => {
    expect(normalizeHexColor('#ABC')).toBe('#aabbcc');
    expect(normalizeHexColor('#1D4ED8')).toBe('#1d4ed8');
    expect(() => normalizeHexColor('blue')).toThrow();
  });

  it('accepts readable accent colors', () => {
    expect(validateAccentColor('#1d4ed8').ok).toBe(true); // blue-700
    expect(validateAccentColor('#0f766e').ok).toBe(true); // teal-700
    expect(validateAccentColor('#b91c1c').ok).toBe(true); // red-700
  });

  it('rejects colors below 4.5:1 with white text', () => {
    const yellow = validateAccentColor('#facc15');
    expect(yellow.ok).toBe(false);
    if (!yellow.ok) expect(yellow.reason).toMatch(/4.5:1/);
    expect(validateAccentColor('#60a5fa').ok).toBe(false); // blue-400
  });

  it('rejects malformed colors', () => {
    expect(validateAccentColor('red').ok).toBe(false);
    expect(validateAccentColor('#12345').ok).toBe(false);
    expect(validateAccentColor('1d4ed8').ok).toBe(false);
  });
});
