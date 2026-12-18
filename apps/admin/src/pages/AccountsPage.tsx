import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ErrorMessage, Loading } from '../components/ErrorMessage';
import { StatusPill } from '../components/StatusPill';
import { api, query } from '../lib/api';
import { formatDateTime, plural } from '../lib/format';
import { type AccountListItem } from '../lib/types';
import { useDebounced } from '../lib/use-debounced';

export function AccountsPage() {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const search = useDebounced(q.trim(), 250);
  const accounts = useQuery({
    queryKey: ['accounts', search, status],
    queryFn: () =>
      api<{ items: AccountListItem[] }>(`/api/accounts${query({ q: search, status })}`),
    placeholderData: (previous) => previous,
  });

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Customer accounts</h1>
          <p className="muted">Each account has its own portal, branding, TMS codes and users.</p>
        </div>
        <Link to="/accounts/new" className="button">
          New account
        </Link>
      </div>

      <div className="toolbar">
        <label className="grow">
          <span className="visually-hidden">Search</span>
          <input
            type="search"
            placeholder="Search by name, subdomain or TMS code"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
        <label>
          <span className="visually-hidden">Status</span>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All accounts</option>
            <option value="ACTIVE">Active</option>
            <option value="INACTIVE">Deactivated</option>
          </select>
        </label>
      </div>

      {accounts.isPending ? <Loading /> : null}
      <ErrorMessage error={accounts.error} />
      {accounts.data ? (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th scope="col">Customer</th>
                <th scope="col">Status</th>
                <th scope="col">TMS codes</th>
                <th scope="col">Users</th>
                <th scope="col">Shipments, 30 days</th>
                <th scope="col">Last customer sign-in</th>
                <th scope="col">Portal</th>
              </tr>
            </thead>
            <tbody>
              {accounts.data.items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="empty">
                    {search || status ? 'No accounts match.' : 'No accounts yet.'}
                  </td>
                </tr>
              ) : (
                accounts.data.items.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <span className="swatch" style={{ background: a.accentColor }} aria-hidden />
                      <Link to={`/accounts/${a.id}`} className="strong-link">
                        {a.name}
                      </Link>
                      <div className="sub">{a.slug}</div>
                    </td>
                    <td>
                      <StatusPill status={a.status} />
                    </td>
                    <td>
                      {a.codes.length ? (
                        a.codes.map((c) => c.code).join(', ')
                      ) : (
                        <span className="muted">None yet</span>
                      )}
                    </td>
                    <td>
                      {a.activeUsers} active
                      {a.invitedUsers ? <div className="sub">{a.invitedUsers} invited</div> : null}
                    </td>
                    <td>{a.shipmentsLast30Days.toLocaleString('en-US')}</td>
                    <td className="when">{formatDateTime(a.lastCustomerSignInAt)}</td>
                    <td>
                      <a href={a.portalUrl} target="_blank" rel="noreferrer">
                        {a.portalUrl.replace(/^https?:\/\//, '')}
                      </a>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : null}
      {accounts.data ? (
        <p className="muted small">{plural(accounts.data.items.length, 'account')}</p>
      ) : null}
    </>
  );
}
