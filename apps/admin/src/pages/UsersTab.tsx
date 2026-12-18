import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CUSTOMER_ROLE_LABELS, type CustomerRole } from '@portal/shared';
import { type FormEvent, useState } from 'react';
import { ConfirmAction } from '../components/ConfirmAction';
import { ErrorMessage, Loading } from '../components/ErrorMessage';
import { StatusPill } from '../components/StatusPill';
import { useAccountContext, useRefreshAccount } from '../lib/account';
import { api, ApiError, errorMessage } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { type UserChange, type UserRow } from '../lib/types';

type Action = 'resend-invitation' | 'send-password-reset' | 'deactivate' | 'reactivate';

export function UsersTab() {
  const { account } = useAccountContext();
  const refreshAccount = useRefreshAccount(account.id);
  const qc = useQueryClient();
  const usersKey = ['users', account.id];
  const users = useQuery({
    queryKey: usersKey,
    queryFn: () => api<{ items: UserRow[] }>(`/api/accounts/${account.id}/users`),
  });
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<CustomerRole>('CUSTOMER_ADMIN');
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const afterChange = async (text: string, change?: UserChange) => {
    setFeedback(
      change?.emailSent === false
        ? { ok: false, text: change.message ?? 'The email could not be sent.' }
        : { ok: true, text },
    );
    await Promise.all([qc.invalidateQueries({ queryKey: usersKey }), refreshAccount()]);
  };

  const invite = useMutation({
    mutationFn: () =>
      api<UserChange>(`/api/accounts/${account.id}/users`, {
        method: 'POST',
        body: { email, name: name || undefined, role },
      }),
    onSuccess: async (change) => {
      setEmail('');
      setName('');
      await afterChange(
        `Invitation sent to ${change.user.email}. The link works for 72 hours.`,
        change,
      );
    },
  });
  const act = useMutation({
    mutationFn: ({ user, action }: { user: UserRow; action: Action }) =>
      api<UserChange>(`/api/accounts/${account.id}/users/${user.id}/${action}`, { method: 'POST' }),
    onSuccess: (change, { user, action }) =>
      afterChange(
        {
          'resend-invitation': `New invitation sent to ${user.email}. The old link no longer works.`,
          'send-password-reset':
            change.purpose === 'INVITE'
              ? `${user.email} had not accepted yet, so a new invitation was sent.`
              : `Password reset link sent to ${user.email}.`,
          deactivate:
            user.status === 'INVITED'
              ? `Invitation for ${user.email} cancelled.`
              : `${user.email} is deactivated and was signed out.`,
          reactivate:
            change.user.status === 'INVITED'
              ? `${user.email} is back to invited. Resend the invitation so they can set a password.`
              : `${user.email} can sign in again with their existing password.`,
        }[action],
        change,
      ),
    onError: (err) => setFeedback({ ok: false, text: errorMessage(err) }),
  });
  const changeRole = useMutation({
    mutationFn: ({ user, next }: { user: UserRow; next: CustomerRole }) =>
      api<UserChange>(`/api/accounts/${account.id}/users/${user.id}`, {
        method: 'PATCH',
        body: { role: next },
      }),
    onSuccess: (change) =>
      afterChange(
        `${change.user.email} is now ${CUSTOMER_ROLE_LABELS[change.user.role].toLowerCase()}.`,
      ),
    onError: (err) => setFeedback({ ok: false, text: errorMessage(err) }),
  });

  const inactive = account.status !== 'ACTIVE';
  const fieldError = (path: string) =>
    invite.error instanceof ApiError ? invite.error.field(path) : undefined;
  const admins = (status: UserRow['status']) =>
    users.data?.items.filter((u) => u.role === 'CUSTOMER_ADMIN' && u.status === status).length ?? 0;

  function submit(e: FormEvent) {
    e.preventDefault();
    setFeedback(null);
    invite.mutate();
  }

  return (
    <div className="stack">
      <section className="card" aria-labelledby="invite-heading">
        <h2 id="invite-heading">Invite someone</h2>
        {inactive ? (
          <p className="notice warn">Invitations are paused while the account is deactivated.</p>
        ) : (
          <p className="muted small">
            They get an email with a link to set a password on {account.portalUrl}. The link works
            once and expires after 72 hours. Customer admins can invite their own colleagues from
            the portal’s Team page.
          </p>
        )}
        <form className="inline-form wrap" onSubmit={submit} noValidate>
          <label>
            Email
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={inactive}
              aria-invalid={Boolean(fieldError('email'))}
            />
            {fieldError('email') ? <span className="hint bad">{fieldError('email')}</span> : null}
          </label>
          <label>
            Name <span className="muted small">(optional)</span>
            <input value={name} onChange={(e) => setName(e.target.value)} disabled={inactive} />
          </label>
          <label>
            Role
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as CustomerRole)}
              disabled={inactive}
            >
              <option value="CUSTOMER_ADMIN">Admin: shipments, team and alerts</option>
              <option value="CUSTOMER_USER">User: shipments only</option>
            </select>
          </label>
          <button
            type="submit"
            className="primary"
            disabled={inactive || !email || invite.isPending}
          >
            {invite.isPending ? 'Sending…' : 'Send invitation'}
          </button>
        </form>
        <ErrorMessage
          error={invite.error instanceof ApiError && invite.error.fields ? null : invite.error}
        />
      </section>

      {feedback ? (
        <p className={`notice ${feedback.ok ? 'ok' : 'warn'}`} role="status">
          {feedback.text}
        </p>
      ) : null}

      <section className="card" aria-labelledby="users-heading">
        <h2 id="users-heading">Users</h2>
        {users.data && users.data.items.length > 0 && admins('ACTIVE') === 0 ? (
          admins('INVITED') > 0 ? (
            <p className="notice ok">
              No active admin yet: the invited admin can manage the team and alerts once they set a
              password.
            </p>
          ) : (
            <p className="notice warn">
              This account has no active admin, so nobody at the customer can invite colleagues or
              change alerts. Invite or promote one.
            </p>
          )
        ) : null}
        {users.isPending ? <Loading /> : null}
        <ErrorMessage error={users.error} />
        {users.data ? (
          users.data.items.length === 0 ? (
            <p className="muted">No users yet. Invite the customer’s first admin above.</p>
          ) : (
            <div className="table-wrap flat">
              <table className="data">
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
                  {users.data.items.map((u) => (
                    <UserRowView
                      key={u.id}
                      user={u}
                      inactiveAccount={inactive}
                      busy={act.isPending || changeRole.isPending}
                      onAction={(action) => act.mutateAsync({ user: u, action })}
                      onRole={(next) => changeRole.mutate({ user: u, next })}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : null}
      </section>
    </div>
  );
}

function UserRowView({
  user: u,
  inactiveAccount,
  busy,
  onAction,
  onRole,
}: {
  user: UserRow;
  inactiveAccount: boolean;
  busy: boolean;
  onAction: (action: Action) => Promise<unknown>;
  onRole: (next: CustomerRole) => void;
}) {
  const expired =
    u.status === 'INVITED' &&
    (!u.invitationExpiresAt || new Date(u.invitationExpiresAt).getTime() < Date.now());
  return (
    <tr>
      <td>
        <strong>{u.name ?? u.email}</strong>
        {u.name ? <div className="sub">{u.email}</div> : null}
      </td>
      <td>{CUSTOMER_ROLE_LABELS[u.role]}</td>
      <td>
        <StatusPill status={u.status} />
        {u.status === 'INVITED' ? (
          <div className="sub">
            {expired
              ? 'Invitation expired'
              : `Link expires ${formatDateTime(u.invitationExpiresAt)}`}
          </div>
        ) : null}
      </td>
      <td>{formatDateTime(u.lastSignInAt)}</td>
      <td className="actions">
        {u.status === 'INVITED' ? (
          <>
            <button
              type="button"
              disabled={busy || inactiveAccount}
              onClick={() => void onAction('resend-invitation').catch(() => undefined)}
            >
              Resend invitation
            </button>
            <ConfirmAction
              label="Cancel invitation"
              confirmLabel="Cancel invitation"
              onConfirm={() => onAction('deactivate')}
            >
              <p>Cancel the invitation for {u.email}? The emailed link stops working.</p>
            </ConfirmAction>
          </>
        ) : null}
        {u.status === 'ACTIVE' ? (
          <>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                onRole(u.role === 'CUSTOMER_ADMIN' ? 'CUSTOMER_USER' : 'CUSTOMER_ADMIN')
              }
            >
              {u.role === 'CUSTOMER_ADMIN' ? 'Make user' : 'Make admin'}
            </button>
            <button
              type="button"
              disabled={busy || inactiveAccount}
              onClick={() => void onAction('send-password-reset').catch(() => undefined)}
            >
              Send password reset
            </button>
            <ConfirmAction
              label="Deactivate"
              confirmLabel={`Deactivate ${u.email}`}
              onConfirm={() => onAction('deactivate')}
            >
              <p>
                Deactivate {u.email}? They are signed out at once and cannot sign in or get alerts.
                You can reactivate them later.
              </p>
            </ConfirmAction>
          </>
        ) : null}
        {u.status === 'DEACTIVATED' ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void onAction('reactivate').catch(() => undefined)}
          >
            Reactivate
          </button>
        ) : null}
      </td>
    </tr>
  );
}
