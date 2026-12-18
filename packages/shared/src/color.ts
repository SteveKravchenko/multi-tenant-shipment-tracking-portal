/**
 * Accent color rules. The accent color is the background of the header and of buttons, with
 * white text on top, so it must reach WCAG AA contrast (4.5:1) against white.
 */
export const MIN_CONTRAST_WITH_WHITE = 4.5;

const HEX_COLOR = /^#([0-9a-f]{6}|[0-9a-f]{3})$/i;

export function isHexColor(value: string): boolean {
  return HEX_COLOR.test(value);
}

/** Normalizes #ABC / #aabbcc to lowercase 6-digit form (#aabbcc). Throws on invalid input. */
export function normalizeHexColor(value: string): string {
  if (!isHexColor(value)) throw new Error(`Not a hex color: ${value}`);
  let hex = value.slice(1).toLowerCase();
  if (hex.length === 3) {
    hex = hex
      .split('')
      .map((c) => c + c)
      .join('');
  }
  return `#${hex}`;
}

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

/** WCAG 2.x relative luminance. */
export function relativeLuminance(hexColor: string): number {
  const hex = normalizeHexColor(hexColor).slice(1);
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const [light, dark] = la > lb ? [la, lb] : [lb, la];
  return (light + 0.05) / (dark + 0.05);
}

export function contrastWithWhite(hexColor: string): number {
  return contrastRatio(hexColor, '#ffffff');
}

export type ColorValidation =
  { ok: true; ratio: number } | { ok: false; reason: string; ratio?: number };

export function validateAccentColor(value: string): ColorValidation {
  if (!isHexColor(value)) {
    return { ok: false, reason: 'Enter a hex color such as #1d4ed8.' };
  }
  const ratio = contrastWithWhite(value);
  if (ratio < MIN_CONTRAST_WITH_WHITE) {
    return {
      ok: false,
      ratio,
      reason: `Contrast with white text is ${ratio.toFixed(2)}:1. It must be at least ${MIN_CONTRAST_WITH_WHITE}:1 so buttons stay readable.`,
    };
  }
  return { ok: true, ratio };
}
