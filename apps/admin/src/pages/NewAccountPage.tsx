import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { COMMON_TIME_ZONES, validateAccentColor, validateSlug } from '@portal/shared';
import { type FormEvent, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { BrandPreview } from '../components/BrandPreview';
import { ColorField } from '../components/ColorField';
import { ErrorMessage } from '../components/ErrorMessage';
import { api, ApiError, query } from '../lib/api';
import { suggestSlug } from '../lib/format';
import { type AccountDetail, type SlugCheck } from '../lib/types';
import { useDebounced } from '../lib/use-debounced';

export function NewAccountPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [accentColor, setAccentColor] = useState('#1d4ed8');
  const [timeZone, setTimeZone] = useState('America/New_York');
  const [invoicesEnabled, setInvoicesEnabled] = useState(true);

  const effectiveSlug = slugEdited ? slug : suggestSlug(name);
  const checkSlug = useDebounced(effectiveSlug, 300);
  const localSlug = validateSlug(checkSlug);
  const slugCheck = useQuery({
    queryKey: ['slug-check', checkSlug],
    queryFn: () => api<SlugCheck>(`/api/accounts/slug-check${query({ slug: checkSlug })}`),
    enabled: localSlug.ok,
  });

  const create = useMutation({
    mutationFn: () =>
      api<AccountDetail>('/api/accounts', {
        method: 'POST',
        body: { name, slug: effectiveSlug, accentColor, timeZone, invoicesEnabled },
      }),
    onSuccess: async (account) => {
      await qc.invalidateQueries({ queryKey: ['accounts'] });
      navigate(`/accounts/${account.id}/codes`, { state: { created: true } });
    },
  });

  const fieldError = (path: string) =>
    create.error instanceof ApiError ? create.error.field(path) : undefined;
  const slugMessage = !effectiveSlug
    ? null
    : !validateSlug(effectiveSlug).ok
      ? (validateSlug(effectiveSlug) as { reason: string }).reason
      : checkSlug !== effectiveSlug || slugCheck.isFetching
        ? 'Checking…'
        : slugCheck.data?.available
          ? `Available: ${slugCheck.data.portalUrl}`
          : (slugCheck.data?.reason ?? null);
  const slugOk = validateSlug(effectiveSlug).ok && slugCheck.data?.available === true;
  const canSubmit =
    name.trim().length >= 2 &&
    slugOk &&
    checkSlug === effectiveSlug &&
    validateAccentColor(accentColor).ok &&
    !create.isPending;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (canSubmit) create.mutate();
  }

  return (
    <>
      <p className="breadcrumb">
        <Link to="/">Accounts</Link> / New account
      </p>
      <h1>New customer account</h1>
      <div className="two-col">
        <form className="card" onSubmit={submit} noValidate>
          <label>
            Customer name
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Acme Foods"
              required
              autoFocus
            />
            {fieldError('name') ? <span className="hint bad">{fieldError('name')}</span> : null}
          </label>

          <div className="field">
            <label htmlFor="slug">Subdomain</label>
            <div className="slug-row">
              <input
                id="slug"
                value={effectiveSlug}
                onChange={(e) => {
                  setSlugEdited(true);
                  setSlug(e.target.value.toLowerCase());
                }}
                spellCheck={false}
                aria-describedby="slug-help"
              />
            </div>
            <p id="slug-help" className={slugOk ? 'hint ok' : 'hint'} aria-live="polite">
              {fieldError('slug') ?? slugMessage ?? 'Lowercase letters, numbers and dashes.'}
            </p>
            <p className="hint muted">The subdomain cannot be changed later.</p>
          </div>

          <ColorField
            value={accentColor}
            onChange={setAccentColor}
            error={fieldError('accentColor')}
          />

          <label>
            Time zone
            <select value={timeZone} onChange={(e) => setTimeZone(e.target.value)}>
              {COMMON_TIME_ZONES.map((z) => (
                <option key={z} value={z}>
                  {z.replace(/_/g, ' ')}
                </option>
              ))}
            </select>
            <span className="hint muted">Times on the portal, in exports and in emails.</span>
          </label>

          <label className="checkbox">
            <input
              type="checkbox"
              checked={invoicesEnabled}
              onChange={(e) => setInvoicesEnabled(e.target.checked)}
            />
            Show invoices on the portal
          </label>

          <ErrorMessage
            error={create.error instanceof ApiError && create.error.fields ? null : create.error}
          />
          <div className="form-actions">
            <button type="submit" className="primary" disabled={!canSubmit}>
              {create.isPending ? 'Creating…' : 'Create account'}
            </button>
            <Link to="/">Cancel</Link>
          </div>
          <p className="hint muted">
            Next you’ll add the customer’s TMS codes, then invite their first admin. You can upload
            a logo on the account’s Settings tab.
          </p>
        </form>
        <BrandPreview
          name={name}
          accentColor={accentColor}
          logoUrl={null}
          portalUrl={
            slugCheck.data?.portalUrl ?? (effectiveSlug ? `https://${effectiveSlug}.…` : null)
          }
        />
      </div>
    </>
  );
}
