import { isHexColor, normalizeHexColor } from '@portal/shared';

/**
 * A small copy of the customer's sign-in page, so staff see the branding before saving it.
 */
export function BrandPreview({
  name,
  accentColor,
  logoUrl,
  portalUrl,
}: {
  name: string;
  accentColor: string;
  logoUrl: string | null;
  portalUrl: string | null;
}) {
  const color = isHexColor(accentColor) ? normalizeHexColor(accentColor) : '#9ca3af';
  return (
    <figure className="preview" aria-label="Sign-in page preview">
      <div className="preview-address">{portalUrl ?? 'https://…'}</div>
      <div className="preview-page">
        <div className="preview-band" style={{ background: color }} />
        <div className="preview-card">
          <div className="preview-brand">
            {logoUrl ? (
              <img src={logoUrl} alt={`${name || 'Customer'} logo`} />
            ) : (
              <strong style={{ color }}>{name || 'Customer name'}</strong>
            )}
          </div>
          <div className="preview-title">Sign in to track your shipments</div>
          <div className="preview-input" />
          <div className="preview-input" />
          <div className="preview-button" style={{ background: color }}>
            Sign in
          </div>
        </div>
      </div>
      <figcaption className="muted small">Preview of the customer’s sign-in page</figcaption>
    </figure>
  );
}
