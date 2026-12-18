import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isValidEmail, normalizeEmail } from '@portal/shared';
import { useEffect, useState } from 'react';
import { ErrorMessage, Loading } from '../components/ErrorMessage';
import { useAccountContext } from '../lib/account';
import { api } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { type AlertSetting, type AlertsResponse, type RecipientOption } from '../lib/types';

/** The account's three shipment emails. Customer admins manage the same settings on the portal. */
export function AlertsTab() {
  const { account } = useAccountContext();
  const alerts = useQuery({
    queryKey: ['alerts', account.id],
    queryFn: () => api<AlertsResponse>(`/api/accounts/${account.id}/alerts`),
  });
  return (
    <div className="stack">
      <p className="muted small">
        Each alert is emailed once per load, with the account’s logo and color and a link to{' '}
        {account.portalUrl}. The customer’s admins can change these on the portal’s Alerts page.
        {account.status !== 'ACTIVE' ? ' Nothing is sent while the account is deactivated.' : ''}
      </p>
      {alerts.isPending ? <Loading /> : null}
      <ErrorMessage error={alerts.error} />
      {alerts.data?.items.map((setting) => (
        <AlertCard
          key={setting.event}
          accountId={account.id}
          setting={setting}
          users={alerts.data.users}
        />
      ))}
    </div>
  );
}

function AlertCard({
  accountId,
  setting,
  users,
}: {
  accountId: string;
  setting: AlertSetting;
  users: RecipientOption[];
}) {
  const qc = useQueryClient();
  const [enabled, setEnabled] = useState(setting.enabled);
  const [userIds, setUserIds] = useState(setting.recipientUserIds);
  const [emails, setEmails] = useState(setting.externalEmails);
  const [draft, setDraft] = useState('');
  const [draftError, setDraftError] = useState<string | null>(null);

  // Reset to the saved values when they change, not on every refetch.
  useEffect(() => {
    setEnabled(setting.enabled);
    setUserIds(setting.recipientUserIds);
    setEmails(setting.externalEmails);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setting.updatedAt]);

  const save = useMutation({
    mutationFn: () =>
      api<AlertSetting>(`/api/accounts/${accountId}/alerts/${setting.event}`, {
        method: 'PUT',
        body: { enabled, recipientUserIds: userIds, externalEmails: emails },
      }),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ['alerts', accountId] }),
        qc.invalidateQueries({ queryKey: ['history', accountId] }),
      ]),
  });

  const dirty =
    enabled !== setting.enabled ||
    [...userIds].sort().join() !== [...setting.recipientUserIds].sort().join() ||
    emails.join() !== setting.externalEmails.join();
  const choosable = users.filter((u) => u.status !== 'DEACTIVATED' || userIds.includes(u.id));

  function addEmail() {
    const value = normalizeEmail(draft);
    if (!value) return;
    if (!isValidEmail(value)) {
      setDraftError(`${draft.trim()} is not a valid email address.`);
      return;
    }
    setDraftError(null);
    if (!emails.includes(value)) setEmails([...emails, value]);
    setDraft('');
  }

  return (
    <section className="card" aria-labelledby={`alert-${setting.event}`}>
      <div className="alert-head">
        <div>
          <h2 id={`alert-${setting.event}`}>{setting.label}</h2>
          <p className="muted small">{setting.description}</p>
        </div>
        <label className="checkbox switch">
          <input
            type="checkbox"
            role="switch"
            checked={enabled}
            aria-label={`${setting.label} alert`}
            onChange={(e) => setEnabled(e.target.checked)}
          />
          {enabled ? 'On' : 'Off'}
        </label>
      </div>
      <div className="alert-grid">
        <fieldset className="recipients">
          <legend>Account users</legend>
          {choosable.length === 0 ? <p className="muted small">No users yet.</p> : null}
          {choosable.map((u) => (
            <label key={u.id} className="checkbox">
              <input
                type="checkbox"
                checked={userIds.includes(u.id)}
                onChange={(e) =>
                  setUserIds(
                    e.target.checked ? [...userIds, u.id] : userIds.filter((x) => x !== u.id),
                  )
                }
              />
              <span>
                {u.name ?? u.email}
                {u.name ? <span className="sub"> {u.email}</span> : null}
                {u.status === 'INVITED' ? <span className="sub"> (invited)</span> : null}
                {u.status === 'DEACTIVATED' ? (
                  <span className="sub error"> (deactivated: remove)</span>
                ) : null}
              </span>
            </label>
          ))}
        </fieldset>
        <div className="recipients">
          <span className="label-text">Outside addresses</span>
          {emails.length ? (
            <ul className="chips">
              {emails.map((address) => (
                <li key={address}>
                  {address}
                  <button
                    type="button"
                    aria-label={`Remove ${address}`}
                    onClick={() => setEmails(emails.filter((x) => x !== address))}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted small">None.</p>
          )}
          <div className="inline-form">
            <input
              type="email"
              value={draft}
              aria-label={`Add an address to the ${setting.label} alert`}
              placeholder="dock@customer.com"
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addEmail();
                }
              }}
            />
            <button type="button" onClick={addEmail} disabled={!draft.trim()}>
              Add
            </button>
          </div>
          {draftError ? <p className="hint bad">{draftError}</p> : null}
        </div>
      </div>
      <ErrorMessage error={save.error} />
      <div className="form-actions">
        <button
          type="button"
          className="primary"
          disabled={!dirty || save.isPending}
          onClick={() => save.mutate()}
        >
          {save.isPending ? 'Saving…' : 'Save'}
        </button>
        <span className="hint" role="status">
          {save.isSuccess && !dirty
            ? 'Saved.'
            : setting.updatedAt
              ? `Last changed ${formatDateTime(setting.updatedAt)}${setting.updatedBy ? ` by ${setting.updatedBy}` : ''}.`
              : 'Never changed.'}
        </span>
      </div>
    </section>
  );
}
