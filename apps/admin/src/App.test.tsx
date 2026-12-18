import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { createQueryClient } from './lib/query-client';
import { type AccountDetail, type UserRow } from './lib/types';

const json = (status: number, body: unknown) =>
  status === 204
    ? new Response(null, { status })
    : new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      });

function account(overrides: Partial<AccountDetail> = {}): AccountDetail {
  return {
    id: 'a1',
    name: 'Globex',
    slug: 'globex',
    status: 'ACTIVE',
    accentColor: '#9f1239',
    timeZone: 'America/Chicago',
    invoicesEnabled: false,
    logoUrl: null,
    portalUrl: 'https://globex.portal.test',
    createdAt: '2026-12-01T15:00:00.000Z',
    statusChangedAt: null,
    codes: [
      {
        code: 'GLOBEX01',
        tmsCustomerName: 'Globex Corporation',
        addedAt: '2026-12-01T15:00:00.000Z',
        addedBy: 'pat@buckeyefreight.test',
        lastSyncedAt: '2026-12-18T12:00:00.000Z',
        lastSyncError: null,
        backfillStatus: 'DONE',
      },
    ],
    users: { active: 1, invited: 0, deactivated: 0 },
    shipments: 12,
    shipmentsLast30Days: 9,
    lastCustomerSignInAt: '2026-12-17T15:00:00.000Z',
    ...overrides,
  };
}

/** A small, stateful stand-in for the admin API. */
function fakeApi(opts: { signedIn?: boolean; mailFails?: boolean } = {}) {
  let signedIn = opts.signedIn ?? true;
  const accounts = new Map<string, AccountDetail>([['a1', account()]]);
  const users = new Map<string, UserRow[]>([
    [
      'a1',
      [
        {
          id: 'u1',
          email: 'lee@globex.example',
          name: 'Lee Admin',
          role: 'CUSTOMER_ADMIN',
          status: 'ACTIVE',
          invitedAt: null,
          activatedAt: '2026-12-01T15:00:00.000Z',
          deactivatedAt: null,
          lastSignInAt: '2026-12-17T15:00:00.000Z',
          invitationExpiresAt: null,
        },
      ],
    ],
  ]);
  const calls: Array<{ method: string; path: string; body: unknown }> = [];
  const alertItems = (['PICKED_UP', 'LATE', 'DELIVERED'] as const).map((event) => ({
    event,
    label: { PICKED_UP: 'Picked up', LATE: 'Running late', DELIVERED: 'Delivered' }[event],
    description: '',
    enabled: false,
    recipientUserIds: [] as string[],
    externalEmails: [] as string[],
    updatedAt: null as string | null,
    updatedBy: null as string | null,
  }));

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'https://admin.portal.test');
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ method, path: url.pathname, body });
    const route = `${method} ${url.pathname}`;
    let m: RegExpMatchArray | null;

    if (route === 'GET /api/auth/options') {
      return json(200, {
        google: true,
        devSignIn: true,
        domain: 'buckeyefreight.test',
        companyName: 'Buckeye Freight',
      });
    }
    if (route === 'POST /api/auth/dev-sign-in') {
      signedIn = true;
      return json(200, { email: body.email, name: null });
    }
    if (!signedIn) return json(401, { error: 'unauthorized', message: 'Sign in to continue.' });
    if (route === 'GET /api/me')
      return json(200, { email: 'pat@buckeyefreight.test', name: 'Pat' });
    if (route === 'POST /api/auth/sign-out') {
      signedIn = false;
      return json(204, null);
    }
    if (route === 'GET /api/accounts') {
      const items = [...accounts.values()].map((a) => ({
        ...a,
        activeUsers: a.users.active,
        invitedUsers: a.users.invited,
      }));
      return json(200, { items });
    }
    if (route === 'GET /api/accounts/slug-check') {
      const slug = url.searchParams.get('slug')!;
      return json(
        200,
        [...accounts.values()].some((a) => a.slug === slug)
          ? { slug, available: false, reason: 'Another account already uses this subdomain.' }
          : { slug, available: true, portalUrl: `https://${slug}.portal.test` },
      );
    }
    if (route === 'POST /api/accounts') {
      const created = account({
        id: 'a2',
        ...body,
        portalUrl: `https://${body.slug}.portal.test`,
        codes: [],
        users: { active: 0, invited: 0, deactivated: 0 },
        shipments: 0,
      });
      accounts.set('a2', created);
      users.set('a2', []);
      return json(201, created);
    }
    if (route === 'POST /api/tms-codes/check') {
      const known: Record<string, [string, number]> = {
        ACME01: ['Acme Foods Inc.', 42],
        GLOBEX01: ['Globex Corporation', 7],
      };
      const hit = known[body.code];
      return json(200, {
        code: body.code,
        found: Boolean(hit),
        tmsCustomerName: hit?.[0] ?? null,
        tmsActive: hit ? true : null,
        recentLoads: hit?.[1] ?? null,
        windowDays: 30,
        mappedTo: body.code === 'GLOBEX01' ? { id: 'a1', name: 'Globex', slug: 'globex' } : null,
        historyLoad: body.code !== 'GLOBEX01',
      });
    }
    if ((m = url.pathname.match(/^\/api\/accounts\/(\w+)$/))) {
      const a = accounts.get(m[1]!);
      if (!a) return json(404, { error: 'not_found', message: 'Not found.' });
      if (method === 'PATCH') accounts.set(a.id, { ...a, ...body });
      return json(200, accounts.get(a.id));
    }
    if ((m = url.pathname.match(/^\/api\/accounts\/(\w+)\/(deactivate|reactivate)$/))) {
      const a = accounts.get(m[1]!)!;
      accounts.set(a.id, { ...a, status: m[2] === 'deactivate' ? 'INACTIVE' : 'ACTIVE' });
      return json(200, accounts.get(a.id));
    }
    if ((m = url.pathname.match(/^\/api\/accounts\/(\w+)\/codes$/))) {
      const a = accounts.get(m[1]!)!;
      const code = {
        code: body.code,
        tmsCustomerName: 'Acme Foods Inc.',
        addedAt: '2026-12-18T15:00:00.000Z',
        addedBy: 'pat@buckeyefreight.test',
        lastSyncedAt: null,
        lastSyncError: null,
        backfillStatus: 'PENDING' as const,
      };
      accounts.set(a.id, { ...a, codes: [...a.codes, code] });
      return json(201, code);
    }
    if ((m = url.pathname.match(/^\/api\/accounts\/(\w+)\/users$/))) {
      const list = users.get(m[1]!)!;
      if (method === 'GET') return json(200, { items: list });
      const user: UserRow = {
        id: `u${list.length + 10}`,
        email: body.email,
        name: body.name ?? null,
        role: body.role,
        status: 'INVITED',
        invitedAt: '2026-12-18T15:00:00.000Z',
        activatedAt: null,
        deactivatedAt: null,
        lastSignInAt: null,
        invitationExpiresAt: new Date(Date.now() + 72 * 3600_000).toISOString(),
      };
      list.push(user);
      return json(
        201,
        opts.mailFails
          ? {
              user,
              emailSent: false,
              message: 'The change was saved, but the email could not be sent.',
            }
          : { user, emailSent: true },
      );
    }
    if ((m = url.pathname.match(/^\/api\/accounts\/(\w+)\/alerts$/))) {
      return json(200, {
        items: alertItems,
        users: users
          .get(m[1]!)!
          .map(({ id, email, name, status }) => ({ id, email, name, status })),
      });
    }
    if ((m = url.pathname.match(/^\/api\/accounts\/(\w+)\/alerts\/(\w+)$/)) && method === 'PUT') {
      const item = alertItems.find((i) => i.event === m![2])!;
      Object.assign(item, body, {
        updatedAt: '2026-12-18T15:00:00.000Z',
        updatedBy: 'pat@buckeyefreight.test',
      });
      return json(200, item);
    }
    if ((m = url.pathname.match(/^\/api\/accounts\/(\w+)\/history$/))) {
      return json(200, {
        items: [
          {
            id: 'h1',
            at: '2026-12-01T15:00:00.000Z',
            actorType: 'STAFF',
            actorEmail: 'pat@buckeyefreight.test',
            action: 'account.created',
            summary: 'Created the account (globex)',
          },
        ],
        total: 1,
        page: 1,
        pageSize: 50,
      });
    }
    return json(404, { error: 'not_found', message: 'Not found.' });
  });
  return { fetchMock, calls };
}

function renderApp(path: string) {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter
        initialEntries={[path]}
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

let api: ReturnType<typeof fakeApi>;
function useApi(opts: Parameters<typeof fakeApi>[0] = {}) {
  api = fakeApi(opts);
  vi.stubGlobal('fetch', api.fetchMock);
}

describe('staff sign-in', () => {
  beforeEach(() => useApi({ signedIn: false }));

  it('sends signed-out visitors to sign-in, keeping where they were going', async () => {
    renderApp('/accounts/a1/users');
    const google = await screen.findByRole('link', { name: 'Sign in with Google' });
    expect(google).toHaveAttribute(
      'href',
      `/api/auth/google/start?next=${encodeURIComponent('/accounts/a1/users')}`,
    );
    expect(screen.getByText(/Buckeye Freight staff only/)).toBeInTheDocument();
  });

  it('explains a refused Google account', async () => {
    renderApp('/sign-in?error=not_allowed');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Use your buckeyefreight.test Google account. Other Google accounts cannot sign in here.',
    );
  });

  it('signs in with the development sign-in and shows the accounts', async () => {
    const user = userEvent.setup();
    renderApp('/');
    await user.type(await screen.findByLabelText('Staff email'), 'pat@buckeyefreight.test');
    await user.click(screen.getByRole('button', { name: 'Sign in without Google' }));
    expect(await screen.findByRole('heading', { name: 'Customer accounts' })).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Globex' })).toBeInTheDocument();
    expect(screen.getByText('GLOBEX01')).toBeInTheDocument();
    const row = screen.getByRole('link', { name: 'Globex' }).closest('tr')!;
    expect(within(row).getByText('1 active')).toBeInTheDocument();
    expect(within(row).getByText('9')).toBeInTheDocument();
    expect(within(row).getByText(/Dec 17, 2026/)).toBeInTheDocument();
  });
});

describe('creating an account', () => {
  beforeEach(() => useApi());

  it('suggests a subdomain, checks it, enforces contrast and previews the branding', async () => {
    const user = userEvent.setup();
    renderApp('/accounts/new');
    await user.type(await screen.findByLabelText('Customer name'), 'Acme Foods, Inc.');
    expect(screen.getByLabelText('Subdomain')).toHaveValue('acme-foods-inc');
    expect(
      await screen.findByText('Available: https://acme-foods-inc.portal.test'),
    ).toBeInTheDocument();
    const preview = screen.getByRole('figure', { name: 'Portal preview' });
    // Both the portal header and the sign-in page show the name until a logo is uploaded.
    expect(within(preview).getAllByText('Acme Foods, Inc.')).toHaveLength(2);

    const color = screen.getByLabelText('Accent color');
    await user.clear(color);
    await user.type(color, '#ffff00');
    expect(screen.getByText(/Contrast with white text is 1\.07:1/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create account' })).toBeDisabled();

    await user.clear(color);
    await user.type(color, '#0f766e');
    expect(screen.getByText(/Contrast with white text: 5\.\d\d:1/)).toBeInTheDocument();
    // The header and buttons in the preview use the chosen color.
    expect(screen.getByTestId('preview-header')).toHaveStyle({
      backgroundColor: 'rgb(15, 118, 110)',
    });
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    expect(
      await screen.findByText(/Account created\. Add the customer’s TMS codes next/),
    ).toBeInTheDocument();
    const create = api.calls.find((c) => c.method === 'POST' && c.path === '/api/accounts');
    expect(create!.body).toEqual({
      name: 'Acme Foods, Inc.',
      slug: 'acme-foods-inc',
      accentColor: '#0f766e',
      timeZone: 'America/New_York',
      invoicesEnabled: true,
    });
  });

  it('says when a subdomain is taken', async () => {
    const user = userEvent.setup();
    renderApp('/accounts/new');
    await user.type(await screen.findByLabelText('Customer name'), 'Globex');
    expect(
      await screen.findByText('Another account already uses this subdomain.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create account' })).toBeDisabled();
  });
});

describe('an account', () => {
  it('checks a TMS code before adding it (shows the TMS name and load count)', async () => {
    useApi();
    const user = userEvent.setup();
    renderApp('/accounts/a1/codes');
    await user.type(await screen.findByLabelText('TMS customer code'), 'acme01');
    await user.click(screen.getByRole('button', { name: 'Check' }));
    expect(await screen.findByText('Acme Foods Inc.')).toBeInTheDocument();
    expect(screen.getByText('42 loads with pickup in the last 30 days.')).toBeInTheDocument();
    expect(screen.getByText(/its past shipments will be loaded too/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Add ACME01 to Globex' }));
    expect(await screen.findByText('Waiting to load past shipments')).toBeInTheDocument();
  });

  it('refuses a code that is already on an account', async () => {
    useApi();
    const user = userEvent.setup();
    renderApp('/accounts/a1/codes');
    await user.type(await screen.findByLabelText('TMS customer code'), 'GLOBEX01');
    await user.click(screen.getByRole('button', { name: 'Check' }));
    expect(await screen.findByText('This code is already on this account.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add GLOBEX01 to Globex' })).toBeDisabled();
  });

  it('invites a user and says when the email could not be sent', async () => {
    useApi({ mailFails: true });
    const user = userEvent.setup();
    renderApp('/accounts/a1/users');
    expect(await screen.findByText('Lee Admin')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Email'), 'kim@globex.example');
    await user.click(screen.getByRole('button', { name: 'Send invitation' }));
    expect(await screen.findByRole('status')).toHaveTextContent(/email could not be sent/);
    expect(await screen.findByText('kim@globex.example')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Resend invitation' })).toBeInTheDocument();
  });

  it('asks before deactivating, spelling out what happens', async () => {
    useApi();
    const user = userEvent.setup();
    renderApp('/accounts/a1');
    await user.click(await screen.findByRole('button', { name: 'Deactivate account' }));
    expect(
      screen.getByText('Everyone signed in is signed out at once, and nobody can sign in.'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Yes, deactivate Globex' }));
    expect(
      await screen.findByText(/This account is deactivated: its users cannot sign in/),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reactivate account' })).toBeInTheDocument();
  });

  it('turns an alert on for account users and outside addresses', async () => {
    useApi();
    const user = userEvent.setup();
    renderApp('/accounts/a1/alerts');
    const card = (await screen.findByRole('heading', { name: 'Running late' })).closest('section')!;
    const scope = within(card);
    await user.click(scope.getByRole('switch', { name: 'Running late alert' }));
    await user.click(scope.getByRole('checkbox', { name: /Lee Admin/ }));
    await user.type(
      scope.getByRole('textbox', { name: 'Add an address to the Running late alert' }),
      'dock@globex.example{Enter}',
    );
    await user.click(scope.getByRole('button', { name: 'Save' }));
    expect(await scope.findByText('Saved.')).toBeInTheDocument();
    const put = api.calls.find((c) => c.method === 'PUT');
    expect(put).toEqual({
      method: 'PUT',
      path: '/api/accounts/a1/alerts/LATE',
      body: { enabled: true, recipientUserIds: ['u1'], externalEmails: ['dock@globex.example'] },
    });
  });

  it('shows the account history', async () => {
    useApi();
    renderApp('/accounts/a1/history');
    expect(await screen.findByText('Created the account (globex)')).toBeInTheDocument();
    expect(screen.getByText('pat@buckeyefreight.test (staff)')).toBeInTheDocument();
  });

  it('goes back to sign-in when the session has ended', async () => {
    useApi();
    const user = userEvent.setup();
    renderApp('/');
    await user.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('link', { name: 'Sign in with Google' })).toBeInTheDocument();
  });
});
