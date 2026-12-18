import { isHexColor, normalizeHexColor } from '@portal/shared';

/**
 * Small copies of the customer's portal header and sign-in page, so staff see the branding
 * (logo, header, buttons and links in the accent color) before saving it.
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
  const brand = logoUrl ? (
    <img src={logoUrl} alt={`${name || 'Customer'} logo`} />
  ) : (
    <strong style={{ color }}>{name || 'Customer name'}</strong>
  );
  return (
    <figure className="preview" aria-label="Portal preview">
      <div className="preview-address">{portalUrl ?? 'https://…'}</div>
      <div className="preview-window">
        <div className="preview-header" style={{ background: color }} data-testid="preview-header">
          <span className="preview-chip">{brand}</span>
          <span className="preview-nav">Shipments</span>
          <span className="preview-signout">Sign out</span>
        </div>
        <div className="preview-body">
          <div className="preview-row">
            <span style={{ color }} className="preview-link">
              Load 48213
            </span>
            <span className="preview-button" style={{ background: color }}>
              Export CSV
            </span>
          </div>
          <div className="preview-line" />
          <div className="preview-line short" />
        </div>
      </div>
      <div className="preview-page">
        <div className="preview-band" style={{ background: color }} />
        <div className="preview-card">
          <div className="preview-brand">{brand}</div>
          <div className="preview-title">Sign in to track your shipments</div>
          <div className="preview-input" />
          <div className="preview-input" />
          <div className="preview-button" style={{ background: color }}>
            Sign in
          </div>
        </div>
      </div>
      <figcaption className="muted small">
        Preview of the portal header and the sign-in page
      </figcaption>
    </figure>
  );
}
