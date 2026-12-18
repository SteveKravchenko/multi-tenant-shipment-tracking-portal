import { useEffect, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { ErrorMessage } from '../components/ErrorMessage';
import { Pagination } from '../components/Pagination';
import { StatusBadge } from '../components/StatusBadge';
import { api, query } from '../lib/api';
import { useBranding } from '../lib/branding';
import { dateTime, place } from '../lib/format';
import { type ShipmentPage } from '../lib/types';

const FILTERS = [
  { value: '', label: 'All shipments' },
  { value: 'active', label: 'Active' },
  { value: 'late', label: 'Running late' },
  { value: 'delivered', label: 'Delivered' },
];

export function ShipmentsPage() {
  const { timeZone } = useBranding();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const status = params.get('status') ?? '';
  const page = Number(params.get('page') ?? 1) || 1;
  const [search, setSearch] = useState(q);

  // Search as you type, after a short pause.
  useEffect(() => {
    const t = setTimeout(() => {
      if (search !== q) update({ q: search, page: '1' });
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  function update(changes: Record<string, string>) {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setParams(next, { replace: true });
  }

  const filters = { q, status };
  const { data, error, isFetching } = useQuery({
    queryKey: ['shipments', filters, page],
    queryFn: ({ signal }) =>
      api<ShipmentPage>(`/api/shipments${query({ ...filters, page, pageSize: 25 })}`, { signal }),
    placeholderData: keepPreviousData,
  });

  return (
    <section>
      <div className="page-head">
        <h1>Shipments</h1>
        <a className="button" href={`/api/shipments/export.csv${query(filters)}`} download>
          Export CSV
        </a>
      </div>

      <div className="toolbar" role="search">
        <label className="grow">
          <span className="visually-hidden">Search shipments</span>
          <input
            type="search"
            placeholder="Search load, PO, BOL or reference number, or city"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </label>
        <label>
          <span className="visually-hidden">Status</span>
          <select value={status} onChange={(e) => update({ status: e.target.value, page: '1' })}>
            {FILTERS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <ErrorMessage error={error} />

      <div className="table-wrap" aria-busy={isFetching}>
        <table className="shipments">
          <thead>
            <tr>
              <th scope="col">Load</th>
              <th scope="col">Status</th>
              <th scope="col">Origin</th>
              <th scope="col">Destination</th>
              <th scope="col">Pickup</th>
              <th scope="col">ETA / delivered</th>
            </tr>
          </thead>
          <tbody>
            {data?.items.map((s) => (
              <tr key={s.id}>
                <td>
                  <Link to={`/shipments/${s.id}`} className="load-link">
                    {s.loadNumber}
                  </Link>
                  <div className="sub">
                    {[s.poNumber && `PO ${s.poNumber}`, s.customerReference]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                </td>
                <td>
                  <StatusBadge status={s.status} isLate={s.isLate} />
                </td>
                <td>{place(s.origin)}</td>
                <td>{place(s.destination)}</td>
                <td className="when">{dateTime(s.pickupAppointmentStart, timeZone)}</td>
                <td className="when">
                  {s.status === 'DELIVERED'
                    ? dateTime(s.deliveredAt, timeZone)
                    : s.status === 'CANCELLED'
                      ? '—'
                      : dateTime(s.eta, timeZone)}
                </td>
              </tr>
            ))}
            {data && data.items.length === 0 && (
              <tr>
                <td colSpan={6} className="empty">
                  {q || status ? 'No shipments match your search.' : 'No shipments yet.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {data && (
        <Pagination
          page={data.page}
          pageSize={data.pageSize}
          total={data.total}
          onPage={(p) => update({ page: String(p) })}
        />
      )}
      <p className="muted small">Times shown in {timeZone.replace('_', ' ')} time.</p>
    </section>
  );
}
