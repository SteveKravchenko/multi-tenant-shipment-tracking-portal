import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type CustomerRole, type UserStatus } from '@portal/shared';
import { type FormEvent, useState } from 'react';
import { ErrorMessage } from '../components/ErrorMessage';
import { api, ApiError } from '../lib/api';
import { useMe } from '../lib/auth';
import { dateTime } from '../lib/format';

interface TeamMember {
  id: string;
  email: string;
  name: string | null;
  role: CustomerRole;
  status: UserStatus;
  lastSignInAt: string | null;
  invitationExpiresAt: string | null;
}

interface Change {
  user: TeamMember;
  emailSent?: boolean;
  message?: string;
}

const ROLE_LABELS: Record<CustomerRole, string> = {
  CUSTOMER_ADMIN: 'Admin',
  CUSTOMER_USER: 'User',
};

const STATUS_LABELS: Record<UserStatus, string> = {
  ACTIVE: 'Active',
  INVITED: 'Invited',
  DEACTIVATED: 'Deactivated',
};

const errorText = (err: unknown) =>
  err instanceof ApiError ? err.message : 'Something went wrong. Please try again.';

/** For customer admins: invite colleagues and manage who can see this account's shipments. */
export function TeamPage() {
  const { data: me } = useMe();
  const qc = useQueryClient();
  const tz = me!.account.timeZone;
  const team = useQuery({
    queryKey: ['team'],
    queryFn: () => api<{ items: TeamMember[]; selfUserId: string }>('/api/team'),
  });
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<CustomerRole>('CUSTOMER_USER');
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);

  const done = async (text: string, change?: Change) => {
    setFeedback(
      change?.emailSent === false
        ? { ok: false, text: change.message ?? 'The email could not be sent.' }
        : { ok: true, text },
    );
    setConfirming(null);
    await qc.invalidateQueries({ queryKey: ['team'] });
  };
  const failed = (err: unknown) => setFeedback({ ok: false, text: errorText(err) });

  const invite = useMutation({
    mutationFn: () =>
      api<Change>('/api/team', {
        method: 'POST',
        body: { email, name: name || undefined, role },
      }),
    onSuccess: async (change) => {
      setEmail('');
      setName('');
      await done(
        `We emailed an invitation to ${change.user.email}. The link works once, for 72 hours.`,
        change,
      );
    },
  });
  const act = useMutation({
    mutationFn: ({ user, action }: { user: TeamMember; action: string }) =>
      api<Change>(`/api/team/${user.id}/${action}`, { method: 'POST' }),
    onSuccess: (change, { user, action }) =>
      done(
        action === 'resend-invitation'
          ? `We sent ${user.email} a new invitation. The earlier link no longer works.`
          : action === 'deactivate'
            ? user.status === 'INVITED'
              ? `The invitation for ${user.email} is cancelled.`
              : `${user.email} no longer has access and was signed out.`
            : change.user.status === 'INVITED'
              ? `${user.email} is invited again. Send them a new invitation so they can set a password.`
              : `${user.email} can sign in again.`,
        change,
      ),
    onError: failed,
  });
  const setRoleOf = useMutation({
    mutationFn: ({ user, next }: { user: TeamMember; next: CustomerRole }) =>
      api<Change>(`/api/team/${user.id}`, { method: 'PATCH', body: { role: next } }),
    onSuccess: (change) =>
      done(
        change.user.role === 'CUSTOMER_ADMIN'
          ? `${change.user.email} is now an admin.`
          : `${change.user.email} is now a user.`,
      ),
    onError: failed,
  });

  const busy = act.isPending || setRoleOf.isPending;
  const fieldError = invite.error instanceof ApiError ? invite.error.fields?.[0]?.message : null;

  function submit(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    invite.mutate();
  }

  return (
    <section className="team">
      <div className="page-head">
        <div>
          <h1>Team</h1>
          <p className="muted">
            People who can see {me!.account.name} shipments. Admins can also manage the team.
          </p>
        </div>
      </div>

      <form className="card invite-form" onSubmit={submit} noValidate>
        <h2>Invite a colleague</h2>
        <div className="form-row">
          <label>
            Email
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="off"
              aria-invalid={Boolean(fieldError)}
            />
          </label>
          <label>
            Name <span className="muted small">(optional)</span>
            <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
          </label>
          <label>
            Role
            <select value={role} onChange={(e) => setRole(e.target.value as CustomerRole)}>
              <option value="CUSTOMER_USER">User: sees shipments</option>
              <option value="CUSTOMER_ADMIN">Admin: also manages the team</option>
            </select>
          </label>
          <button type="submit" className="primary" disabled={!email || invite.isPending}>
            {invite.isPending ? 'Sending…' : 'Send invitation'}
          </button>
        </div>
        {fieldError ? (
          <p className="error" role="alert">
            {fieldError}
          </p>
        ) : (
          <ErrorMessage error={invite.error} />
        )}
      </form>

      {feedback ? (
        <p className={feedback.ok ? 'notice ok' : 'notice warn'} role="status">
          {feedback.text}
        </p>
      ) : null}

      <ErrorMessage error={team.error} />
      {team.isPending ? <div className="page-loading" aria-busy="true" /> : null}
      {team.data ? (
        <div className="table-wrap">
          <table className="shipments">
            <thead>
              <tr>
                <th scope="col">Person</th>
                <th scope="col">Role</th>
                <th scope="col">Status</th>
                <th scope="col">Last sign-in</th>
                <th scope="col">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {team.data.items.map((u) => {
                const self = u.id === team.data.selfUserId;
                return (
                  <tr key={u.id}>
                    <td>
                      <strong>{u.name ?? u.email}</strong>
                      {self ? <span className="muted"> (you)</span> : null}
                      {u.name ? <div className="sub">{u.email}</div> : null}
                    </td>
                    <td>{ROLE_LABELS[u.role]}</td>
                    <td>
                      <span className={`badge badge-user-${u.status.toLowerCase()}`}>
                        {STATUS_LABELS[u.status]}
                      </span>
                      {u.status === 'INVITED' ? (
                        <div className="sub">
                          {u.invitationExpiresAt &&
                          new Date(u.invitationExpiresAt).getTime() > Date.now()
                            ? `Link expires ${dateTime(u.invitationExpiresAt, tz)}`
                            : 'Invitation expired'}
                        </div>
                      ) : null}
                    </td>
                    <td className="when">{dateTime(u.lastSignInAt, tz)}</td>
                    <td className="row-actions">
                      {self ? null : confirming === u.id ? (
                        <span className="confirm-inline">
                          {u.status === 'INVITED'
                            ? 'Cancel this invitation?'
                            : `Remove ${u.email}'s access?`}{' '}
                          <button
                            type="button"
                            className="danger"
                            disabled={busy}
                            onClick={() => act.mutate({ user: u, action: 'deactivate' })}
                          >
                            {u.status === 'INVITED' ? 'Cancel invitation' : 'Deactivate'}
                          </button>
                          <button type="button" onClick={() => setConfirming(null)}>
                            Keep
                          </button>
                        </span>
                      ) : (
                        <>
                          {u.status === 'INVITED' ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => act.mutate({ user: u, action: 'resend-invitation' })}
                            >
                              Resend invitation
                            </button>
                          ) : null}
                          {u.status === 'ACTIVE' ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                setRoleOf.mutate({
                                  user: u,
                                  next:
                                    u.role === 'CUSTOMER_ADMIN'
                                      ? 'CUSTOMER_USER'
                                      : 'CUSTOMER_ADMIN',
                                })
                              }
                            >
                              {u.role === 'CUSTOMER_ADMIN' ? 'Make user' : 'Make admin'}
                            </button>
                          ) : null}
                          {u.status === 'DEACTIVATED' ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => act.mutate({ user: u, action: 'reactivate' })}
                            >
                              Reactivate
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="danger-outline"
                              disabled={busy}
                              onClick={() => setConfirming(u.id)}
                            >
                              {u.status === 'INVITED' ? 'Cancel invitation' : 'Deactivate'}
                            </button>
                          )}
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
