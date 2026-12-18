import createDOMPurify from 'dompurify';
import { JSDOM } from 'jsdom';

export const MAX_LOGO_BYTES = 1024 * 1024;

export type LogoType = 'image/png' | 'image/jpeg' | 'image/svg+xml';

export class LogoError extends Error {}

/** Detects the real file type from its bytes; the file name and declared type are ignored. */
export function detectLogoType(body: Buffer): LogoType | null {
  if (
    body.length >= 8 &&
    body.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return 'image/png';
  }
  if (body.length >= 3 && body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff) {
    return 'image/jpeg';
  }
  const head = body
    .subarray(0, 2048)
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .trimStart();
  // Optional XML declaration, comments and doctype, then the <svg> root.
  const withoutProlog = head
    .replace(/^<\?xml[^>]*\?>\s*/i, '')
    .replace(/^(<!--[\s\S]*?-->\s*)*/, '')
    .replace(/^<!DOCTYPE[^>]*>\s*/i, '')
    .replace(/^(<!--[\s\S]*?-->\s*)*/, '');
  if (/^<svg[\s>]/i.test(withoutProlog)) return 'image/svg+xml';
  return null;
}

const window = new JSDOM('').window;
const purify = createDOMPurify(window as unknown as Parameters<typeof createDOMPurify>[0]);

const SAFE_DATA_IMAGE = /^data:image\/(png|jpeg);base64,[a-z0-9+/=\s]+$/i;

// Strip every reference that would load something from outside the file.
purify.addHook('afterSanitizeAttributes', (node) => {
  for (const attr of ['href', 'xlink:href']) {
    const value = node.getAttribute(attr);
    if (value === null) continue;
    const v = value.trim();
    const isImage = node.nodeName.toLowerCase() === 'image';
    if (!(v.startsWith('#') || (isImage && SAFE_DATA_IMAGE.test(v)))) {
      node.removeAttribute(attr);
    }
  }
  const style = node.getAttribute('style');
  if (style && /url\s*\(\s*['"]?(?!#)/i.test(style)) node.removeAttribute('style');
  for (const name of node.getAttributeNames()) {
    if (/^on/i.test(name)) node.removeAttribute(name);
    const value = node.getAttribute(name) ?? '';
    if (/url\s*\(\s*['"]?(?!#)/i.test(value)) node.removeAttribute(name);
  }
});

/**
 * Removes scripts, event handlers, external references, embedded HTML (foreignObject) and
 * animation tricks from an SVG. The logo is also served with a CSP that forbids scripts, so
 * this is one of two layers.
 */
export function sanitizeSvg(svg: string): string {
  const clean = purify.sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    // <use> is safe once the hook above has removed every non-fragment reference.
    ADD_TAGS: ['use'],
    FORBID_TAGS: [
      'script',
      'foreignObject',
      'style',
      'a',
      'animate',
      'set',
      'animateTransform',
      'animateMotion',
      'iframe',
    ],
    FORBID_ATTR: ['onload', 'onerror', 'onclick', 'onbegin', 'onend'],
    NAMESPACE: 'http://www.w3.org/2000/svg',
  });
  if (!/^<svg[\s>]/i.test(clean.trim()))
    throw new LogoError('The SVG file has no drawable content.');
  return clean;
}

/** Validates an uploaded logo and returns the bytes to store. */
export function prepareLogo(body: Buffer): { body: Buffer; contentType: LogoType } {
  if (body.length === 0) throw new LogoError('The file is empty.');
  if (body.length > MAX_LOGO_BYTES) throw new LogoError('Logos can be at most 1 MB.');
  const type = detectLogoType(body);
  if (!type) throw new LogoError('Upload a PNG, JPG or SVG file.');
  if (type !== 'image/svg+xml') return { body, contentType: type };
  const clean = Buffer.from(sanitizeSvg(body.toString('utf8')), 'utf8');
  if (clean.length > MAX_LOGO_BYTES) throw new LogoError('Logos can be at most 1 MB.');
  return { body: clean, contentType: type };
}
