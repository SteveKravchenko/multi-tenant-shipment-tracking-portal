import { type FormEvent, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { ErrorMessage, Loading } from '../components/ErrorMessage';
import { api } from '../lib/api';
import { useAuthOptions, useMe, useRefreshMe } from '../lib/auth';

function safeNext(value: string | null): string {
  return value && value.startsWith('/') && !value.startsWith('//') ? value : '/';
}

function googleError(code: string | null, domain: string): string | null {
  switch (code) {
    case null:
      return null;
    case 'not_allowed':
      return `Use your ${domain} Google account. Other Google accounts cannot sign in here.`;
    case 'expired':
      return 'The sign-in took too long or was started in another browser. Try again.';
    case 'cancelled':
      return 'Sign-in was cancelled.';
    case 'not_configured':
      return 'Google sign-in is not set up on this server yet.';
    default:
      return 'Google sign-in did not work. Try again.';
  }
}

export function SignInPage() {
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const me = useMe();
  const options = useAuthOptions();
  const refreshMe = useRefreshMe();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  if (me.data) return <Navigate to={next} replace />;

  const domain = options.data?.domain ?? 'company';
  // Wait for the options, so the message names the right Google Workspace domain.
  const failure = options.data ? googleError(params.get('error'), domain) : null;

  async function devSignIn(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/api/auth/dev-sign-in', { method: 'POST', body: { email } });
      await refreshMe();
      navigate(next, { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="center-page signin-page">
      <div className="card narrow">
        <h1>Portal admin</h1>
        <p className="muted">
          {options.data?.companyName ? `${options.data.companyName} staff only. ` : 'Staff only. '}
          Sign in with your {domain} Google account.
        </p>
        {failure ? (
          <p className="error" role="alert">
            {failure}
          </p>
        ) : null}
        {options.isPending ? (
          <Loading />
        ) : (
          <a
            className="button google-button"
            href={`/api/auth/google/start?next=${encodeURIComponent(next)}`}
          >
            Sign in with Google
          </a>
        )}
        {options.data?.devSignIn ? (
          <form onSubmit={devSignIn} className="dev-signin">
            <p className="small muted">
              Development sign-in (turned off in production): any {domain} address.
            </p>
            <label>
              Staff email
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={`you@${domain}`}
                required
              />
            </label>
            <button type="submit" disabled={busy}>
              {busy ? 'Signing in…' : 'Sign in without Google'}
            </button>
            <ErrorMessage error={error} />
          </form>
        ) : null}
      </div>
    </div>
  );
}
