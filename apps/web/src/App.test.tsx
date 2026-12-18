import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { BrandingProvider } from './lib/branding';

const branding = {
  name: 'Acme Foods',
  slug: 'acme',
  accentColor: '#0f766e',
  timeZone: 'America/New_York',
  logoUrl: null,
};
const me = {
  user: { id: 'u1', email: 'dana@acme.example', name: 'Dana', role: 'CUSTOMER_ADMIN' },
  account: {
    name: 'Acme Foods',
    slug: 'acme',
    timeZone: 'America/New_York',
    invoicesEnabled: true,
  },
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

/** A stand-in for the portal API: signed out until a correct sign-in. */
function fakeApi(opts: { brandingStatus?: number } = {}) {
  let signedIn = false;
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://acme.portal.test');
    const method = init?.method ?? 'GET';
    switch (`${method} ${url.pathname}`) {
      case 'GET /api/branding':
        return opts.brandingStatus
          ? json(opts.brandingStatus, { error: 'not_found', message: 'Portal not found.' })
          : json(200, branding);
      case 'GET /api/auth/me':
        return signedIn ? json(200, me) : json(401, { error: 'unauthorized' });
      case 'POST /api/auth/sign-in': {
        const body = JSON.parse(String(init?.body));
        if (body.password !== 'right password') {
          return json(401, { error: 'unauthorized', message: 'Wrong email or password.' });
        }
        signedIn = true;
        return json(200, me);
      }
      case 'GET /api/shipments':
        return json(200, { items: [], total: 0, page: 1, pageSize: 25 });
      default:
        return json(404, { error: 'not_found' });
    }
  });
}

function renderApp(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <BrandingProvider>
        <MemoryRouter
          initialEntries={[path]}
          future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        >
          <App />
        </MemoryRouter>
      </BrandingProvider>
    </QueryClientProvider>,
  );
}

describe('customer portal app', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fakeApi());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows the account branding on the sign-in page before anyone signs in', async () => {
    renderApp('/');
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.getByText('Track your Acme Foods shipments.')).toBeInTheDocument();
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe('#0f766e');
  });

  it('lands on the shipments page after signing in (and does not bounce back)', async () => {
    const user = userEvent.setup();
    renderApp('/');
    await screen.findByRole('heading', { name: 'Sign in' });
    await user.type(screen.getByLabelText('Email'), 'dana@acme.example');
    await user.type(screen.getByLabelText('Password'), 'right password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'Shipments' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Sign in' })).not.toBeInTheDocument();
  });

  it('shows the same error for a wrong password', async () => {
    const user = userEvent.setup();
    renderApp('/');
    await screen.findByRole('heading', { name: 'Sign in' });
    await user.type(screen.getByLabelText('Email'), 'dana@acme.example');
    await user.type(screen.getByLabelText('Password'), 'wrong password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Wrong email or password.')).toBeInTheDocument();
  });

  it('shows "Portal not found" when the address is not a portal', async () => {
    vi.stubGlobal('fetch', fakeApi({ brandingStatus: 404 }));
    renderApp('/');
    expect(await screen.findByRole('heading', { name: 'Portal not found' })).toBeInTheDocument();
  });
});
