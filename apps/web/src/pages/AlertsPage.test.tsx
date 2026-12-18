import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { BrandingProvider } from '../lib/branding';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const setting = (event: string, label: string) => ({
  event,
  label,
  description: `${label} description`,
  enabled: false,
  recipientUserIds: [] as string[],
  externalEmails: [] as string[],
  updatedAt: null as string | null,
  updatedBy: null as string | null,
});

function fakeApi(role: 'CUSTOMER_ADMIN' | 'CUSTOMER_USER') {
  const items = [
    setting('PICKED_UP', 'Picked up'),
    setting('LATE', 'Running late'),
    setting('DELIVERED', 'Delivered'),
  ];
  const puts: Array<{ path: string; body: unknown }> = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'https://acme.portal.test');
    const method = init?.method ?? 'GET';
    if (url.pathname === '/api/branding') {
      return json(200, {
        name: 'Acme Foods',
        slug: 'acme',
        accentColor: '#0f766e',
        timeZone: 'America/New_York',
        logoUrl: null,
      });
    }
    if (url.pathname === '/api/auth/me') {
      return json(200, {
        user: { id: 'u1', email: 'dana@acme.example', name: 'Dana', role },
        account: {
          name: 'Acme Foods',
          slug: 'acme',
          timeZone: 'America/New_York',
          invoicesEnabled: true,
        },
      });
    }
    if (url.pathname === '/api/shipments') {
      return json(200, { items: [], total: 0, page: 1, pageSize: 25 });
    }
    if (url.pathname === '/api/alerts') {
      return json(200, {
        items,
        users: [
          { id: 'u1', email: 'dana@acme.example', name: 'Dana', status: 'ACTIVE' },
          { id: 'u2', email: 'sam@acme.example', name: null, status: 'ACTIVE' },
          { id: 'u3', email: 'gone@acme.example', name: null, status: 'DEACTIVATED' },
        ],
      });
    }
    const m = url.pathname.match(/^\/api\/alerts\/(\w+)$/);
    if (m && method === 'PUT') {
      const body = JSON.parse(String(init?.body));
      puts.push({ path: url.pathname, body });
      const item = items.find((i) => i.event === m[1])!;
      Object.assign(item, body, {
        updatedAt: '2026-12-18T15:00:00.000Z',
        updatedBy: 'dana@acme.example',
      });
      return json(200, item);
    }
    return json(404, { error: 'not_found', message: 'Not found.' });
  });
  return { fetchMock, puts };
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

describe('Alerts page', () => {
  let api: ReturnType<typeof fakeApi>;
  beforeEach(() => {
    api = fakeApi('CUSTOMER_ADMIN');
    vi.stubGlobal('fetch', api.fetchMock);
  });

  it('turns an alert on for a colleague and an outside address', async () => {
    const user = userEvent.setup();
    renderApp('/');
    await user.click(await screen.findByRole('link', { name: 'Alerts' }));
    const card = (await screen.findByRole('heading', { name: 'Delivered' })).closest('section')!;
    const scope = within(card);
    // Deactivated people are not offered.
    expect(scope.queryByText('gone@acme.example')).toBeNull();
    await user.click(scope.getByRole('switch', { name: 'Delivered alert' }));
    await user.click(scope.getByRole('checkbox', { name: 'sam@acme.example' }));

    const add = scope.getByRole('textbox', { name: 'Add an address to the Delivered alert' });
    await user.type(add, 'dock at acme');
    await user.click(scope.getByRole('button', { name: 'Add' }));
    expect(scope.getByRole('alert')).toHaveTextContent(
      'dock at acme is not a valid email address.',
    );
    await user.clear(add);
    await user.type(add, 'Dock@Acme.example{Enter}');
    expect(scope.getByText('dock@acme.example')).toBeInTheDocument();
    expect(scope.getByText('2 recipients')).toBeInTheDocument();

    await user.click(scope.getByRole('button', { name: 'Save' }));
    expect(await scope.findByText(/Saved\./)).toBeInTheDocument();
    expect(api.puts).toEqual([
      {
        path: '/api/alerts/DELIVERED',
        body: { enabled: true, recipientUserIds: ['u2'], externalEmails: ['dock@acme.example'] },
      },
    ]);
    expect(scope.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('removes an outside address', async () => {
    const user = userEvent.setup();
    renderApp('/alerts');
    const card = (await screen.findByRole('heading', { name: 'Picked up' })).closest('section')!;
    const scope = within(card);
    await user.type(
      scope.getByRole('textbox', { name: 'Add an address to the Picked up alert' }),
      'ops@acme.example{Enter}',
    );
    await user.click(scope.getByRole('button', { name: 'Remove ops@acme.example' }));
    expect(scope.queryByText('ops@acme.example')).toBeNull();
    expect(scope.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('is not offered to users who are not admins', async () => {
    api = fakeApi('CUSTOMER_USER');
    vi.stubGlobal('fetch', api.fetchMock);
    renderApp('/alerts');
    expect(await screen.findByRole('heading', { name: 'Shipments' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Alerts' })).toBeNull();
  });
});
