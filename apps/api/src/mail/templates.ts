/**
 * Branded email layout used by invitations, password resets and shipment alerts. Each email
 * carries the account's logo and accent color and links only to the account's own subdomain.
 */
export interface EmailBrand {
  accountName: string;
  accentColor: string;
  /** Absolute URL of the account logo, or null to show the account name instead. */
  logoUrl: string | null;
  /** https://<slug>.<base> */
  portalUrl: string;
  companyName: string;
}

export interface EmailContent {
  preheader?: string;
  heading: string;
  paragraphs: string[];
  /** Label/value rows, e.g. load details. */
  facts?: Array<[string, string]>;
  button?: { label: string; url: string };
  /** Smaller links shown under the button. */
  links?: Array<{ label: string; url: string }>;
  footerNote?: string;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderEmail(
  brand: EmailBrand,
  content: EmailContent,
): { html: string; text: string } {
  const color = /^#[0-9a-f]{6}$/i.test(brand.accentColor) ? brand.accentColor : '#1d4ed8';
  const name = escapeHtml(brand.accountName);
  const header = brand.logoUrl
    ? `<img src="${escapeHtml(brand.logoUrl)}" alt="${name}" height="40" style="display:block;max-height:40px;border:0">`
    : `<span style="font-size:20px;font-weight:600;color:#ffffff">${name}</span>`;
  const headerBg = brand.logoUrl ? '#ffffff' : color;
  const facts = content.facts?.length
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:16px 0;border-collapse:collapse">${content.facts
        .map(
          ([k, v]) =>
            `<tr><td style="padding:4px 16px 4px 0;color:#6b7280;font-size:14px">${escapeHtml(k)}</td><td style="padding:4px 0;font-size:14px;color:#111827">${escapeHtml(v)}</td></tr>`,
        )
        .join('')}</table>`
    : '';
  const button = content.button
    ? `<p style="margin:24px 0"><a href="${escapeHtml(content.button.url)}" style="display:inline-block;background:${color};color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:6px;font-weight:600">${escapeHtml(content.button.label)}</a></p>`
    : '';
  const links = content.links?.length
    ? `<p style="margin:0 0 12px;font-size:14px">${content.links
        .map(
          (l) => `<a href="${escapeHtml(l.url)}" style="color:${color}">${escapeHtml(l.label)}</a>`,
        )
        .join(' &middot; ')}</p>`
    : '';
  const paragraphs = content.paragraphs
    .map(
      (p) =>
        `<p style="margin:0 0 12px;font-size:15px;line-height:1.5;color:#111827">${escapeHtml(p)}</p>`,
    )
    .join('');
  const footer = [
    content.footerNote ? escapeHtml(content.footerNote) : '',
    `Sent by ${escapeHtml(brand.companyName)} for ${name}. <a href="${escapeHtml(brand.portalUrl)}" style="color:${color}">${escapeHtml(brand.portalUrl.replace(/^https?:\/\//, ''))}</a>`,
  ]
    .filter(Boolean)
    .join('<br>');

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(content.heading)}</title></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,Helvetica,sans-serif">
<span style="display:none;max-height:0;overflow:hidden">${escapeHtml(content.preheader ?? content.heading)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:24px 0"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:8px;overflow:hidden">
<tr><td style="background:${headerBg};padding:16px 24px;border-bottom:4px solid ${color}">${header}</td></tr>
<tr><td style="padding:24px">
<h1 style="margin:0 0 16px;font-size:20px;color:#111827">${escapeHtml(content.heading)}</h1>
${paragraphs}${facts}${button}${links}
</td></tr>
<tr><td style="padding:16px 24px;background:#f9fafb;color:#6b7280;font-size:12px;line-height:1.5">${footer}</td></tr>
</table></td></tr></table>
</body></html>`;

  const text = [
    content.heading,
    '',
    ...content.paragraphs,
    ...(content.facts?.length ? ['', ...content.facts.map(([k, v]) => `${k}: ${v}`)] : []),
    ...(content.button ? ['', `${content.button.label}: ${content.button.url}`] : []),
    ...(content.links ?? []).map((l) => `${l.label}: ${l.url}`),
    '',
    ...(content.footerNote ? [content.footerNote] : []),
    `Sent by ${brand.companyName} for ${brand.accountName}. ${brand.portalUrl}`,
  ].join('\n');

  return { html, text };
}
