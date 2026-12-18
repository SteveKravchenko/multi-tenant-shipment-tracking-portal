import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type AlertEvent, isValidEmail, normalizeEmail } from '@portal/shared';
import { type FormEvent, useEffect, useState } from 'react';
import { ErrorMessage } from '../components/ErrorMessage';
import { api } from '../lib/api';
import { useMe } from '../lib/auth';
import { dateTime } from '../lib/format';

export interface AlertSetting {
  event: AlertEvent;
  label: string;
  description: string;
  enabled: boolean;
  recipientUserIds: string[];
  externalEmails: string[];
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface RecipientOption {
  id: string;
  email: string;
  name: string | null;
  status: 'ACTIVE' | 'INVITED' | 'DEACTIVATED';
}

interface AlertsResponse {
  items: AlertSetting[];
  users: RecipientOption[];
}

/** For customer admins: which shipment emails go out, and to whom. */
export function AlertsPage() {
  const { data: me } = useMe();
  const alerts = useQuery({
    queryKey: ['alerts'],
    queryFn: () => api<AlertsResponse>('/api/alerts'),
  });
  return (
    <section>
      <div className="page-head">
        <div>
          <h1>Alerts</h1>
          <p className="muted">
            Emails about {me!.account.name} shipments. Each one is sent once per load, with your
            logo and a link back to this portal.
          </p>
        </div>
      </div>
      <ErrorMessage error={alerts.error} />
      {alerts.isPending ? <div className="page-loading" aria-busy="true" /> : null}
      <div className="alert-cards">
        {alerts.data?.items.map((setting) => (
          <AlertCard
            key={setting.event}
            setting={setting}
            users={alerts.data.users}
            timeZone={me!.account.timeZone}
          />
        ))}
      </div>
    </section>
  );
}

function AlertCard({
  setting,
  users,
  timeZone,
}: {
  setting: AlertSetting;
  users: RecipientOption[];
  timeZone: string;
}) {
  const qc = useQueryClient();
  const [enabled, setEnabled] = useState(setting.enabled);
  const [userIds, setUserIds] = useState<string[]>(setting.recipientUserIds);
  const [emails, setEmails] = useState<string[]>(setting.externalEmails);
  const [draft, setDraft] = useState('');
  const [draftError, setDraftError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  // Start again from the saved values only when they change (a save here or elsewhere), not
  // on every refetch: refocusing the window must not throw away unsaved edits.
  useEffect(() => {
    setEnabled(setting.enabled);
    setUserIds(setting.recipientUserIds);
    setEmails(setting.externalEmails);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [setting.updatedAt]);

  const save = useMutation({
    mutationFn: () =>
      api<AlertSetting>(`/api/alerts/${setting.event}`, {
        method: 'PUT',
        body: { enabled, recipientUserIds: userIds, externalEmails: emails },
      }),
    onSuccess: async () => {
      setSaved(true);
      await qc.invalidateQueries({ queryKey: ['alerts'] });
    },
  });

  const dirty =
    enabled !== setting.enabled ||
    [...userIds].sort().join() !== [...setting.recipientUserIds].sort().join() ||
    emails.join() !== setting.externalEmails.join();
  const choosable = users.filter((u) => u.status !== 'DEACTIVATED' || userIds.includes(u.id));
  const count = userIds.length + emails.length;
  const id = `alert-${setting.event.toLowerCase()}`;

  function addEmail(e?: FormEvent) {
    e?.preventDefault();
    const value = normalizeEmail(draft);
    if (!value) return;
    if (!isValidEmail(value)) {
      setDraftError(`${draft.trim()} is not a valid email address.`);
      return;
    }
    setDraftError(null);
    setSaved(false);
    if (!emails.includes(value)) setEmails([...emails, value]);
    setDraft('');
  }

  return (
    <section className="card alert-card" aria-labelledby={`${id}-title`}>
      <div className="alert-head">
        <div>
          <h2 id={`${id}-title`} className="alert-title">
            {setting.label}
          </h2>
          <p className="muted small">{setting.description}</p>
        </div>
        <label className="switch">
          <input
            type="checkbox"
            role="switch"
            checked={enabled}
            aria-label={`${setting.label} alert`}
            onChange={(e) => {
              setEnabled(e.target.checked);
              setSaved(false);
            }}
          />
          <span>{enabled ? 'On' : 'Off'}</span>
        </label>
      </div>

      <fieldset className="recipients" disabled={save.isPending}>
        <legend>People on your team</legend>
        {choosable.length === 0 ? <p className="muted small">No users yet.</p> : null}
        {choosable.map((u) => (
          <label key={u.id} className="checkbox">
            <input
              type="checkbox"
              checked={userIds.includes(u.id)}
              onChange={(e) => {
                setSaved(false);
                setUserIds(
                  e.target.checked ? [...userIds, u.id] : userIds.filter((x) => x !== u.id),
                );
              }}
            />
            <span>
              {u.name ?? u.email}
              {u.name ? <span className="muted small"> {u.email}</span> : null}
              {u.status === 'INVITED' ? <span className="muted small"> (invited)</span> : null}
              {u.status === 'DEACTIVATED' ? (
                <span className="error small"> (deactivated: remove)</span>
              ) : null}
            </span>
          </label>
        ))}
      </fieldset>

      <div className="recipients">
        <span className="legend">Other addresses</span>
        <p className="muted small">For example a receiving dock or a shared inbox.</p>
        {emails.length ? (
          <ul className="chips">
            {emails.map((address) => (
              <li key={address}>
                {address}
                <button
                  type="button"
                  aria-label={`Remove ${address}`}
                  onClick={() => {
                    setSaved(false);
                    setEmails(emails.filter((x) => x !== address));
                  }}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="add-email">
          <input
            type="email"
            value={draft}
            aria-label={`Add an address to the ${setting.label} alert`}
            placeholder="dock@yourcompany.com"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') addEmail(e);
            }}
          />
          <button type="button" onClick={() => addEmail()} disabled={!draft.trim()}>
            Add
          </button>
        </div>
        {draftError ? (
          <p className="error small" role="alert">
            {draftError}
          </p>
        ) : null}
      </div>

      <ErrorMessage error={save.error} />
      <div className="alert-actions">
        <button
          type="button"
          className="primary"
          disabled={!dirty || save.isPending}
          onClick={() => {
            setSaved(false);
            save.mutate();
          }}
        >
          {save.isPending ? 'Saving…' : 'Save'}
        </button>
        <span className="muted small" role="status">
          {saved && !dirty
            ? 'Saved.'
            : enabled
              ? `${count} ${count === 1 ? 'recipient' : 'recipients'}`
              : 'Off: nobody is emailed.'}
          {setting.updatedAt && !dirty
            ? ` Last changed ${dateTime(setting.updatedAt, timeZone)}${setting.updatedBy ? ` by ${setting.updatedBy}` : ''}.`
            : null}
        </span>
      </div>
    </section>
  );
}
