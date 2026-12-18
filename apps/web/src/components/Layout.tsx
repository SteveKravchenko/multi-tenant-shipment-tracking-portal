import { type ReactNode } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { useMe, useSignOut } from '../lib/auth';
import { useBranding } from '../lib/branding';

export function BrandMark({ large = false }: { large?: boolean }) {
  const b = useBranding();
  if (b.logoUrl) {
    return (
      <span className={large ? 'brand-logo large' : 'brand-logo'}>
        <img src={b.logoUrl} alt={b.name} />
      </span>
    );
  }
  return <span className={large ? 'brand-name large' : 'brand-name'}>{b.name}</span>;
}

export function Layout({ children }: { children: ReactNode }) {
  const { data: me } = useMe();
  const signOut = useSignOut();
  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="app-header">
        <div className="app-header-inner">
          <Link to="/" className="brand" aria-label="Shipments home">
            <BrandMark />
          </Link>
          <nav aria-label="Main">
            <NavLink to="/" end>
              Shipments
            </NavLink>
            {me?.user.role === 'CUSTOMER_ADMIN' ? (
              <>
                <NavLink to="/alerts">Alerts</NavLink>
                <NavLink to="/team">Team</NavLink>
              </>
            ) : null}
          </nav>
          <div className="user-menu">
            <span className="user-email" title={me?.user.email}>
              {me?.user.name ?? me?.user.email}
            </span>
            <button type="button" className="header-button" onClick={() => void signOut()}>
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
