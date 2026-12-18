import { describe, expect, it } from 'vitest';
import { renderPortalNotFound } from './not-found-page';

describe('renderPortalNotFound', () => {
  it('shows the main phone number and escapes configured text', () => {
    const html = renderPortalNotFound('Buckeye <Freight>', '(614) 555-0100');
    expect(html).toContain('Portal not found');
    expect(html).toContain('(614) 555-0100');
    expect(html).toContain('href="tel:6145550100"');
    expect(html).toContain('Buckeye &lt;Freight&gt;');
    expect(html).not.toContain('<Freight>');
  });
});
