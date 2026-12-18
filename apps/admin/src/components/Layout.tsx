import { type ReactNode } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { useAuthOptions, useSignOut } from '../lib/auth';
import { type Me } from '../lib/types';

export function Layout({ me, children }: { me: Me; children: ReactNode }) {
  const options = useAuthOptions();
  const signOut = useSignOut();
  const navigate = useNavigate();
  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="app-header">
        <div className="app-header-inner">
          <Link to="/" className="brand">
            <span className="brand-name">Portal admin</span>
            {options.data?.companyName ? (
              <span className="brand-company">{options.data.companyName}</span>
            ) : null}
          </Link>
          <nav aria-label="Main">
            <NavLink to="/" end>
              Accounts
            </NavLink>
          </nav>
          <div className="user-menu">
            <span className="user-email" title={me.email}>
              {me.name ?? me.email}
            </span>
            <button
              type="button"
              className="header-button"
              onClick={async () => {
                await signOut();
                navigate('/sign-in', { replace: true });
              }}
            >
              Sign out
            </button>
          </div>
        </div>
      </header>
      <main id="main" className="app-main">
        {children}
      </main>
    </>
  );
}
