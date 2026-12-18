import { Link, NavLink, Outlet, useLocation, useParams } from 'react-router-dom';
import { ErrorMessage, Loading } from '../components/ErrorMessage';
import { StatusPill } from '../components/StatusPill';
import { useAccount } from '../lib/account';
import { formatDate, formatDateTime, plural } from '../lib/format';

export function AccountPage() {
  const { id = '' } = useParams();
  const location = useLocation();
  const account = useAccount(id);
  const created = (location.state as { created?: boolean } | null)?.created;

  if (account.isPending) return <Loading />;
  if (account.isError) {
    return (
      <>
        <p className="breadcrumb">
          <Link to="/">Accounts</Link>
        </p>
        <ErrorMessage error={account.error} />
      </>
    );
  }
  const a = account.data;
  return (
    <>
      <p className="breadcrumb">
        <Link to="/">Accounts</Link> / {a.name}
      </p>
      <div className="page-head">
        <div>
          <h1>
            <span className="swatch large" style={{ background: a.accentColor }} aria-hidden />
            {a.name} <StatusPill status={a.status} />
          </h1>
          <p className="muted">
            <a href={a.portalUrl} target="_blank" rel="noreferrer">
              {a.portalUrl}
            </a>{' '}
            · created {formatDate(a.createdAt)} · {plural(a.users.active, 'active user')} ·{' '}
            {plural(a.shipmentsLast30Days, 'shipment')} in the last 30 days · last customer sign-in{' '}
            {a.lastCustomerSignInAt ? formatDateTime(a.lastCustomerSignInAt) : 'never'}
          </p>
        </div>
      </div>
      {created ? (
        <p className="notice ok" role="status">
          Account created. Add the customer’s TMS codes next, then invite their first admin on the
          Users tab.
        </p>
      ) : null}
      {a.status === 'INACTIVE' ? (
        <p className="notice warn" role="status">
          This account is deactivated: its users cannot sign in and no emails are sent. Its data is
          kept. Reactivate it on the Settings tab.
        </p>
      ) : null}
      <nav className="tabs" aria-label="Account sections">
        <NavLink to="" end>
          Settings
        </NavLink>
        <NavLink to="codes">TMS codes ({a.codes.length})</NavLink>
        <NavLink to="users">Users ({a.users.active + a.users.invited})</NavLink>
        <NavLink to="alerts">Alerts</NavLink>
        <NavLink to="history">History</NavLink>
      </nav>
      <Outlet context={{ account: a }} />
    </>
  );
}
