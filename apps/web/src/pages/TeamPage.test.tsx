import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { BrandingProvider } from '../lib/branding';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const branding = {
  name: 'Acme Foods',
  slug: 'acme',
  accentColor: '#0f766e',
  timeZone: 'America/New_York',
  logoUrl: null,
};

interface Member {
  id: string;
  email: string;
  name: string | null;
  role: 'CUSTOMER_ADMIN' | 'CUSTOMER_USER';
  status: 'ACTIVE' | 'INVITED' | 'DEACTIVATED';
  lastSignInAt: string | null;
  invitationExpiresAt: string | null;
}

function fakeApi(role: 'CUSTOMER_ADMIN' | 'CUSTOMER_USER') {
  const team: Member[] = [
    {
      id: 'u1',
      email: 'dana@acme.example',
      name: 'Dana Reyes',
      role: 'CUSTOMER_ADMIN',
      status: 'ACTIVE',
      lastSignInAt: '2026-12-18T14:00:00.000Z',
      invitationExpiresAt: null,
    },
    {
      id: 'u2',
      email: 'sam@acme.example',
      name: null,
      role: 'CUSTOMER_USER',
      status: 'ACTIVE',
      lastSignInAt: null,
      invitationExpiresAt: null,
    },
  ];
  const calls: string[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'https://acme.portal.test');
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push(`${method} ${url.pathname}`);
    let m: RegExpMatchArray | null;
    if (url.pathname === '/api/branding') return json(200, branding);
    if (url.pathname === '/api/auth/me') {
      return json(200, {
        user: { id: 'u1', email: 'dana@acme.example', name: 'Dana Reyes', role },
        account: {
          name: 'Acme Foods',
          slug: 'acme',
          timeZone: 'America/New_York',
          invoicesEnabled: true,
        },
      });
    }
    if (url.pathname === '/api/shipments')
      return json(200, { items: [], total: 0, page: 1, pageSize: 25 });
    if (url.pathname === '/api/team' && method === 'GET') {
      return json(200, { items: team, selfUserId: 'u1' });
    }
    if (url.pathname === '/api/team' && method === 'POST') {
      if (team.some((t) => t.email === body.email)) {
        return json(409, { error: 'conflict', message: `${body.email} already has access.` });
      }
      const user: Member = {
        id: `u${team.length + 1}`,
        email: body.email,
        name: body.name ?? null,
        role: body.role,
        status: 'INVITED',
        lastSignInAt: null,
        invitationExpiresAt: new Date(Date.now() + 72 * 3600_000).toISOString(),
      };
      team.push(user);
      return json(201, { user, emailSent: true });
    }
    if ((m = url.pathname.match(/^\/api\/team\/(\w+)$/)) && method === 'PATCH') {
      const user = team.find((t) => t.id === m![1])!;
      Object.assign(user, body);
      return json(200, { user });
    }
    if (
      (m = url.pathname.match(/^\/api\/team\/(\w+)\/(deactivate|reactivate|resend-invitation)$/))
    ) {
      const user = team.find((t) => t.id === m![1])!;
      if (m[2] === 'deactivate') user.status = 'DEACTIVATED';
      if (m[2] === 'reactivate') user.status = 'ACTIVE';
      return json(200, { user, emailSent: m[2] === 'resend-invitation' ? true : undefined });
    }
    return json(404, { error: 'not_found', message: 'Not found.' });
  });
  return { fetchMock, calls };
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

describe('Team page', () => {
  let api: ReturnType<typeof fakeApi>;

  describe('for an admin', () => {
    beforeEach(() => {
      api = fakeApi('CUSTOMER_ADMIN');
      vi.stubGlobal('fetch', api.fetchMock);
    });

    it('is linked from the header and lists the team, marking the signed-in admin', async () => {
      const user = userEvent.setup();
      renderApp('/');
      await user.click(await screen.findByRole('link', { name: 'Team' }));
      expect(await screen.findByRole('heading', { name: 'Team' })).toBeInTheDocument();
      const table = await screen.findByRole('table');
      const dana = within(table).getByText('Dana Reyes').closest('tr')!;
      expect(within(dana).getByText('(you)')).toBeInTheDocument();
      // No buttons that would lock the admin out of their own account.
      expect(within(dana).queryByRole('button')).toBeNull();
      const sam = screen.getByText('sam@acme.example').closest('tr')!;
      expect(within(sam).getByRole('button', { name: 'Make admin' })).toBeInTheDocument();
    });

    it('invites a colleague', async () => {
      const user = userEvent.setup();
      renderApp('/team');
      await user.type(await screen.findByLabelText('Email'), 'kim@acme.example');
      await user.type(screen.getByLabelText(/^Name/), 'Kim Park');
      await user.selectOptions(screen.getByLabelText('Role'), 'CUSTOMER_ADMIN');
      await user.click(screen.getByRole('button', { name: 'Send invitation' }));
      expect(await screen.findByRole('status')).toHaveTextContent(
        'We emailed an invitation to kim@acme.example. The link works once, for 72 hours.',
      );
      const kim = (await screen.findByText('Kim Park')).closest('tr')!;
      expect(within(kim).getByText('Invited')).toBeInTheDocument();
      expect(within(kim).getByText(/Link expires/)).toBeInTheDocument();
      expect(within(kim).getByRole('button', { name: 'Resend invitation' })).toBeInTheDocument();
    });

    it('shows why an invitation was refused', async () => {
      const user = userEvent.setup();
      renderApp('/team');
      await user.type(await screen.findByLabelText('Email'), 'sam@acme.example');
      await user.click(screen.getByRole('button', { name: 'Send invitation' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'sam@acme.example already has access.',
      );
    });

    it('asks before deactivating someone, then offers to reactivate', async () => {
      const user = userEvent.setup();
      renderApp('/team');
      const sam = (await screen.findByText('sam@acme.example')).closest('tr')!;
      await user.click(within(sam).getByRole('button', { name: 'Deactivate' }));
      expect(within(sam).getByText("Remove sam@acme.example's access?")).toBeInTheDocument();
      await user.click(within(sam).getByRole('button', { name: 'Deactivate' }));
      expect(await screen.findByRole('status')).toHaveTextContent(
        'sam@acme.example no longer has access and was signed out.',
      );
      expect(await within(sam).findByRole('button', { name: 'Reactivate' })).toBeInTheDocument();
      expect(api.calls).toContain('POST /api/team/u2/deactivate');
    });
  });

  it('is not offered to users who are not admins', async () => {
    api = fakeApi('CUSTOMER_USER');
    vi.stubGlobal('fetch', api.fetchMock);
    renderApp('/team');
    expect(await screen.findByRole('heading', { name: 'Shipments' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Team' })).toBeNull();
    expect(api.calls).not.toContain('GET /api/team');
  });
});
