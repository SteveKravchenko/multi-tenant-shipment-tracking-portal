import { type FormEvent, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { BrandMark } from '../components/Layout';
import { ErrorMessage } from '../components/ErrorMessage';
import { api } from '../lib/api';
import { useRefreshMe } from '../lib/auth';
import { useBranding } from '../lib/branding';
import { safeNext } from '../lib/format';

/** Branded before anyone signs in: logo, name and accent color come from the subdomain. */
export function SignInPage() {
  const branding = useBranding();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const refreshMe = useRefreshMe();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/api/auth/sign-in', { method: 'POST', body: { email, password } });
      await refreshMe();
      navigate(safeNext(params.get('next')), { replace: true });
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  return (
    <main className="center-page auth-page">
      <div className="auth-band" aria-hidden="true" />
      <form className="card narrow" onSubmit={submit} noValidate>
        <div className="auth-brand">
          <BrandMark large />
        </div>
        <h1>Sign in</h1>
        <p className="muted">Track your {branding.name} shipments.</p>
        <label>
          Email
          <input
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </label>
        <label>
          Password
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>
        <ErrorMessage error={error} />
        <button type="submit" className="primary block" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <p className="center">
          <Link to="/forgot-password">Forgot your password?</Link>
        </p>
      </form>
    </main>
  );
}
