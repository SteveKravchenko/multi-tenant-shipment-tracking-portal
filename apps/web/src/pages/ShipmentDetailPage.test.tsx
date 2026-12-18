import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { BrandingProvider } from '../lib/branding';
import { type ShipmentDetail } from '../lib/types';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const ID = '6c1b9a52-8a70-4a51-9f0e-3c1f3d2b8e10';
const detail: ShipmentDetail = {
  id: ID,
  loadNumber: '48213',
  poNumber: 'PO-77',
  bolNumber: null,
  customerReference: null,
  status: 'IN_TRANSIT',
  isLate: false,
  origin: { name: null, city: 'Columbus', state: 'OH' },
  destination: { name: null, city: 'Chicago', state: 'IL' },
  pickupAppointmentStart: null,
  deliveryAppointmentStart: null,
  pickedUpAt: null,
  deliveredAt: null,
  eta: null,
  pickupAppointmentEnd: null,
  deliveryAppointmentEnd: null,
  lastLocation: null,
  equipmentType: null,
  weightLbs: null,
  pieces: null,
  updatedAt: '2026-12-18T14:00:00.000Z',
  timeline: [],
};

let calls: string[] = [];

beforeEach(() => {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'https://first.portal.test');
      calls.push(url.pathname);
      if (url.pathname === '/api/branding') {
        return json(200, {
          name: 'Buckeye Appliance',
          slug: 'first',
          accentColor: '#1d4ed8',
          timeZone: 'America/New_York',
          logoUrl: null,
        });
      }
      if (url.pathname === '/api/auth/me') {
        return json(200, {
          user: { id: 'u1', email: 'pat@first.example', name: 'Pat', role: 'CUSTOMER_USER' },
          account: {
            name: 'Buckeye Appliance',
            slug: 'first',
            timeZone: 'America/New_York',
            invoicesEnabled: true,
          },
        });
      }
      if (url.pathname === `/api/shipments/48213` || url.pathname === `/api/shipments/${ID}`) {
        return json(200, detail);
      }
      if (url.pathname === `/api/shipments/${ID}/documents`) return json(200, { items: [] });
      return json(404, { error: 'not_found', message: 'Shipment not found.' });
    }),
  );
});

function Where() {
  const l = useLocation();
  return <output data-testid="where">{`${l.pathname}${l.search}`}</output>;
}

function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <BrandingProvider>
        <MemoryRouter
          initialEntries={[path]}
          future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        >
          <App />
          <Where />
        </MemoryRouter>
      </BrandingProvider>
    </QueryClientProvider>,
  );
}

describe('a link bookmarked in the old portal', () => {
  it('opens the shipment by load number and moves to its own address', async () => {
    renderAt('/shipments/48213?tab=documents');
    expect(await screen.findByRole('heading', { name: 'Load 48213' })).toBeInTheDocument();
    await vi.waitFor(() =>
      expect(screen.getByTestId('where')).toHaveTextContent(`/shipments/${ID}?tab=documents`),
    );
    await vi.waitFor(() => expect(calls).toContain(`/api/shipments/${ID}/documents`));
    expect(calls).not.toContain('/api/shipments/48213/documents');
  });

  it('shows "Shipment not found" for a load the account does not have', async () => {
    renderAt('/shipments/99999');
    expect(await screen.findByRole('heading', { name: 'Shipment not found' })).toBeInTheDocument();
  });
});
