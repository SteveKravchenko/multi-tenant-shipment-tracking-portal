import { type FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { BrandMark } from '../components/Layout';
import { ErrorMessage } from '../components/ErrorMessage';
import { api } from '../lib/api';

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const res = await api<{ message: string }>('/api/auth/forgot-password', {
        method: 'POST',
        body: { email },
      });
      setSent(res.message);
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
        <h1>Reset your password</h1>
        {sent ? (
          <p role="status">{sent}</p>
        ) : (
          <>
            <p className="muted">We will email you a link to choose a new password.</p>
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
            <ErrorMessage error={error} />
            <button type="submit" className="primary block">
              Send link
            </button>
          </>
        )}
        <p className="center">
          <Link to="/sign-in">Back to sign in</Link>
        </p>
      </form>
    </main>
  );
}
