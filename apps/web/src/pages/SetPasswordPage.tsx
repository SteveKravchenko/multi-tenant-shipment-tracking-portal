import { type FormEvent, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BrandMark } from '../components/Layout';
import { ErrorMessage } from '../components/ErrorMessage';
import { api, ApiError } from '../lib/api';
import { useRefreshMe } from '../lib/auth';
import { useBranding } from '../lib/branding';

/**
 * Used by both invitations and password resets. The token is in the URL fragment
 * (#token=...), which browsers never send to the server or in Referer headers.
 */
export function SetPasswordPage() {
  const branding = useBranding();
  const navigate = useNavigate();
  const refreshMe = useRefreshMe();
  const [token] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('token'));
  const [link, setLink] = useState<{ purpose: 'INVITE' | 'RESET'; email: string } | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    // Drop the token from the address bar and history.
    window.history.replaceState(null, '', window.location.pathname);
    if (!token) {
      setLinkError('This link is not complete. Open it from the email again.');
      return;
    }
    api<{ purpose: 'INVITE' | 'RESET'; email: string }>('/api/auth/password-link', {
      method: 'POST',
      body: { token },
    })
      .then(setLink)
      .catch((err) =>
        setLinkError(err instanceof ApiError ? err.message : 'This link is not valid.'),
      );
  }, [token]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError(new ApiError(400, 'mismatch', 'The two passwords do not match.'));
      return;
    }
    try {
      await api('/api/auth/set-password', { method: 'POST', body: { token, password } });
      await refreshMe();
      navigate('/', { replace: true });
    } catch (err) {
      setError(err);
    }
  }

  return (
    <main className="center-page auth-page">
      <div className="auth-band" aria-hidden="true" />
      <form className="card narrow" onSubmit={submit}>
        <div className="auth-brand">
          <BrandMark large />
        </div>
        {linkError ? (
          <>
            <h1>Link not valid</h1>
            <p role="alert">{linkError}</p>
            <p className="center">
              <Link to="/forgot-password">Get a new link</Link>
            </p>
          </>
        ) : !link ? (
          <p aria-busy="true">Checking your link…</p>
        ) : (
          <>
            <h1>
              {link.purpose === 'INVITE'
                ? `Welcome to ${branding.name} tracking`
                : 'Choose a new password'}
            </h1>
            <p className="muted">
              For <strong>{link.email}</strong>. Use at least 10 characters.
            </p>
            <input type="email" autoComplete="username" value={link.email} readOnly hidden />
            <label>
              New password
              <input
                type="password"
                autoComplete="new-password"
                minLength={10}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </label>
            <label>
              Confirm password
              <input
                type="password"
                autoComplete="new-password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                required
              />
            </label>
            <ErrorMessage error={error} />
            <button type="submit" className="primary block">
              {link.purpose === 'INVITE' ? 'Set password and continue' : 'Save password'}
            </button>
          </>
        )}
      </form>
    </main>
  );
}
