import { useMutation } from '@tanstack/react-query';
import { COMMON_TIME_ZONES, validateAccentColor } from '@portal/shared';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { BrandPreview } from '../components/BrandPreview';
import { ColorField } from '../components/ColorField';
import { ConfirmAction } from '../components/ConfirmAction';
import { ErrorMessage } from '../components/ErrorMessage';
import { useAccountContext, useRefreshAccount } from '../lib/account';
import { api, ApiError, upload } from '../lib/api';
import { type AccountDetail } from '../lib/types';

export function SettingsTab() {
  const { account } = useAccountContext();
  const refresh = useRefreshAccount(account.id);
  const [name, setName] = useState(account.name);
  const [accentColor, setAccentColor] = useState(account.accentColor);
  const [timeZone, setTimeZone] = useState(account.timeZone);
  const [invoicesEnabled, setInvoicesEnabled] = useState(account.invoicesEnabled);
  const [saved, setSaved] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  // Another tab or person may have changed the account: start from what was saved.
  useEffect(() => {
    setName(account.name);
    setAccentColor(account.accentColor);
    setTimeZone(account.timeZone);
    setInvoicesEnabled(account.invoicesEnabled);
  }, [account.name, account.accentColor, account.timeZone, account.invoicesEnabled]);

  const save = useMutation({
    mutationFn: () =>
      api<AccountDetail>(`/api/accounts/${account.id}`, {
        method: 'PATCH',
        body: { name, accentColor, timeZone, invoicesEnabled },
      }),
    onSuccess: async (updated) => {
      await refresh(updated);
      setSaved(true);
    },
  });
  const logo = useMutation({
    mutationFn: (file: File | null) =>
      file
        ? upload<AccountDetail>(`/api/accounts/${account.id}/logo`, file)
        : api<AccountDetail>(`/api/accounts/${account.id}/logo`, { method: 'DELETE' }),
    onSuccess: (updated) => refresh(updated),
    onSettled: () => {
      if (fileInput.current) fileInput.current.value = '';
    },
  });
  const status = useMutation({
    mutationFn: (action: 'deactivate' | 'reactivate') =>
      api<AccountDetail>(`/api/accounts/${account.id}/${action}`, { method: 'POST' }),
    onSuccess: (updated) => refresh(updated),
  });

  const dirty =
    name !== account.name ||
    accentColor !== account.accentColor ||
    timeZone !== account.timeZone ||
    invoicesEnabled !== account.invoicesEnabled;
  const fieldError = (path: string) =>
    save.error instanceof ApiError ? save.error.field(path) : undefined;
  const zones = COMMON_TIME_ZONES.includes(account.timeZone)
    ? COMMON_TIME_ZONES
    : [account.timeZone, ...COMMON_TIME_ZONES];

  function submit(e: FormEvent) {
    e.preventDefault();
    setSaved(false);
    save.mutate();
  }

  return (
    <div className="two-col">
      <div className="stack">
        <form className="card" onSubmit={submit} noValidate>
          <h2>Branding and settings</h2>
          <label>
            Customer name
            <input
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setSaved(false);
              }}
            />
            {fieldError('name') ? <span className="hint bad">{fieldError('name')}</span> : null}
          </label>
          <div className="field">
            <span className="label-text">Subdomain</span>
            <p className="readonly">
              {account.slug} <span className="muted small">(cannot be changed)</span>
            </p>
          </div>
          <ColorField
            value={accentColor}
            onChange={(v) => {
              setAccentColor(v);
              setSaved(false);
            }}
            error={fieldError('accentColor')}
          />
          <label>
            Time zone
            <select value={timeZone} onChange={(e) => setTimeZone(e.target.value)}>
              {zones.map((z) => (
                <option key={z} value={z}>
                  {z.replace(/_/g, ' ')}
                </option>
              ))}
            </select>
          </label>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={invoicesEnabled}
              onChange={(e) => setInvoicesEnabled(e.target.checked)}
            />
            Show invoices on the portal
          </label>
          <p className="hint muted">Rate confirmations are never shown to customers.</p>
          <ErrorMessage
            error={save.error instanceof ApiError && save.error.fields ? null : save.error}
          />
          <div className="form-actions">
            <button
              type="submit"
              className="primary"
              disabled={!dirty || !validateAccentColor(accentColor).ok || save.isPending}
            >
              {save.isPending ? 'Saving…' : 'Save changes'}
            </button>
            {saved && !dirty ? (
              <span className="hint ok" role="status">
                Saved. The portal shows the change within a few seconds.
              </span>
            ) : null}
          </div>
        </form>

        <section className="card" aria-labelledby="logo-heading">
          <h2 id="logo-heading">Logo</h2>
          <p className="muted small">
            PNG, JPG or SVG, up to 1 MB. Shown on a white background in the header, on the sign-in
            page and in emails.
          </p>
          {account.logoUrl ? (
            <div className="logo-current">
              <img src={account.logoUrl} alt={`${account.name} logo`} />
            </div>
          ) : (
            <p className="muted">No logo yet: the portal shows the customer’s name instead.</p>
          )}
          <div className="form-actions">
            <label className="button-like">
              {account.logoUrl ? 'Replace logo' : 'Upload logo'}
              <input
                ref={fileInput}
                type="file"
                accept="image/png,image/jpeg,image/svg+xml"
                className="visually-hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) logo.mutate(file);
                }}
              />
            </label>
            {account.logoUrl ? (
              <button type="button" onClick={() => logo.mutate(null)} disabled={logo.isPending}>
                Remove logo
              </button>
            ) : null}
            {logo.isPending ? <span className="muted">Uploading…</span> : null}
          </div>
          <ErrorMessage error={logo.error} />
        </section>

        <section className="card danger-zone" aria-labelledby="status-heading">
          <h2 id="status-heading">Account status</h2>
          {account.status === 'ACTIVE' ? (
            <ConfirmAction
              label="Deactivate account"
              confirmLabel={`Yes, deactivate ${account.name}`}
              onConfirm={() => status.mutateAsync('deactivate')}
            >
              <p>
                <strong>Deactivate {account.name}?</strong>
              </p>
              <ul>
                <li>Everyone signed in is signed out at once, and nobody can sign in.</li>
                <li>No invitations, password emails or shipment alerts are sent.</li>
                <li>Shipments, users and settings are kept. You can reactivate at any time.</li>
              </ul>
            </ConfirmAction>
          ) : (
            <ConfirmAction
              label="Reactivate account"
              confirmLabel={`Yes, reactivate ${account.name}`}
              danger={false}
              onConfirm={() => status.mutateAsync('reactivate')}
            >
              <p>
                <strong>Reactivate {account.name}?</strong> Users can sign in again with their
                existing passwords, and alerts resume.
              </p>
            </ConfirmAction>
          )}
          <ErrorMessage error={status.error} />
        </section>
      </div>
      <BrandPreview
        name={name}
        accentColor={accentColor}
        logoUrl={account.logoUrl}
        portalUrl={account.portalUrl}
      />
    </div>
  );
}
