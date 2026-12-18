import { describe, expect, it } from 'vitest';
import { detectLogoType, LogoError, MAX_LOGO_BYTES, prepareLogo, sanitizeSvg } from './logo';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const svg = (inner: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10">${inner}</svg>`;

describe('detectLogoType', () => {
  it('detects PNG, JPG and SVG from bytes', () => {
    expect(detectLogoType(PNG)).toBe('image/png');
    expect(detectLogoType(JPG)).toBe('image/jpeg');
    expect(detectLogoType(Buffer.from(svg('')))).toBe('image/svg+xml');
    expect(detectLogoType(Buffer.from(`<?xml version="1.0"?>\n<!-- Logo -->\n${svg('')}`))).toBe(
      'image/svg+xml',
    );
  });

  it('refuses everything else, whatever the file is called', () => {
    expect(detectLogoType(Buffer.from('GIF89a....'))).toBeNull();
    expect(detectLogoType(Buffer.from('<html><script>alert(1)</script></html>'))).toBeNull();
    expect(detectLogoType(Buffer.from('RIFF....WEBP'))).toBeNull();
  });
});

describe('prepareLogo', () => {
  it('accepts files up to 1 MB and refuses larger ones', () => {
    const big = Buffer.concat([PNG, Buffer.alloc(MAX_LOGO_BYTES)]);
    expect(() => prepareLogo(big)).toThrow(LogoError);
    expect(prepareLogo(PNG).contentType).toBe('image/png');
  });

  it('refuses empty and unsupported files', () => {
    expect(() => prepareLogo(Buffer.alloc(0))).toThrow(/empty/);
    expect(() => prepareLogo(Buffer.from('GIF89a'))).toThrow(/PNG, JPG or SVG/);
  });
});

describe('sanitizeSvg', () => {
  const attacks: Array<[string, string]> = [
    ['script element', svg('<script>alert(1)</script><rect width="5" height="5"/>')],
    [
      'onload handler',
      svg('<rect width="5" height="5" onload="alert(1)"/>').replace(
        '<svg ',
        '<svg onload="alert(1)" ',
      ),
    ],
    ['javascript link', svg('<a href="javascript:alert(1)"><rect width="5" height="5"/></a>')],
    [
      'foreignObject HTML',
      svg(
        '<foreignObject><body xmlns="http://www.w3.org/1999/xhtml"><script>alert(1)</script></body></foreignObject>',
      ),
    ],
    [
      'animate into href',
      svg(
        '<a><animate attributeName="href" values="javascript:alert(1)"/><rect width="5" height="5"/></a>',
      ),
    ],
    [
      'external image',
      svg('<image href="https://tracker.example/pixel.png" width="5" height="5"/>'),
    ],
    ['external use', svg('<use xlink:href="https://evil.example/sprite.svg#x"/>')],
    ['css url', svg('<rect width="5" height="5" style="fill:url(https://evil.example/x)"/>')],
    ['style element import', svg('<style>@import url(https://evil.example/x.css);</style>')],
  ];

  it.each(attacks)('removes %s', (_name, input) => {
    const out = sanitizeSvg(input);
    expect(out).not.toMatch(/<script|onload|onerror|javascript:|foreignObject|<style|@import/i);
    // No external URL survives (namespace declarations aside).
    expect(out.replace(/xmlns(:\w+)?="[^"]+"/g, '')).not.toMatch(/https?:\/\//);
  });

  it('keeps ordinary drawing, gradients and internal references', () => {
    const input = svg(
      '<defs><linearGradient id="g"><stop offset="0" stop-color="#0f766e"/></linearGradient><path id="p" d="M0 0h10v10z"/></defs>' +
        '<rect width="10" height="10" fill="url(#g)"/><use href="#p"/><text x="1" y="8">ACME</text>',
    );
    const out = sanitizeSvg(input);
    expect(out).toContain('linearGradient');
    expect(out).toContain('fill="url(#g)"');
    expect(out).toContain('href="#p"');
    expect(out).toContain('ACME');
  });

  it('keeps an embedded PNG image', () => {
    const out = sanitizeSvg(
      svg('<image href="data:image/png;base64,iVBORw0KGgo=" width="5" height="5"/>'),
    );
    expect(out).toContain('data:image/png;base64,iVBORw0KGgo=');
  });
});
