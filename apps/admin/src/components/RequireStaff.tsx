import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useMe } from '../lib/auth';
import { ErrorMessage, Loading } from './ErrorMessage';
import { Layout } from './Layout';

/** Every page but sign-in: staff only. Anyone else goes to the sign-in page. */
export function RequireStaff() {
  const me = useMe();
  const location = useLocation();
  if (me.isPending) {
    return (
      <div className="center-page">
        <Loading />
      </div>
    );
  }
  if (me.isError) {
    return (
      <div className="center-page">
        <ErrorMessage error={me.error} />
      </div>
    );
  }
  if (!me.data) {
    const next = location.pathname + location.search;
    return (
      <Navigate
        to={next === '/' ? '/sign-in' : `/sign-in?next=${encodeURIComponent(next)}`}
        replace
      />
    );
  }
  return (
    <Layout me={me.data}>
      <Outlet />
    </Layout>
  );
}
