import { useMutation } from '@tanstack/react-query';
import { isValidTmsCode, normalizeTmsCode } from '@portal/shared';
import { type FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { ConfirmAction } from '../components/ConfirmAction';
import { ErrorMessage } from '../components/ErrorMessage';
import { useAccountContext, useRefreshAccount } from '../lib/account';
import { api } from '../lib/api';
import { formatDate, formatDateTime, plural } from '../lib/format';
import { type BackfillStatus, type CodeCheck, type TmsCode } from '../lib/types';

const HISTORY_LABELS: Record<BackfillStatus, string> = {
  PENDING: 'Waiting to load past shipments',
  RUNNING: 'Loading past shipments…',
  DONE: 'Past shipments loaded',
  FAILED: 'Loading past shipments failed; it will retry',
  NOT_NEEDED: 'New loads only',
};

export function CodesTab() {
  const { account } = useAccountContext();
  const refresh = useRefreshAccount(account.id);
  const [code, setCode] = useState('');
  const normalized = normalizeTmsCode(code);

  const check = useMutation({
    mutationFn: (value: string) =>
      api<CodeCheck>('/api/tms-codes/check', { method: 'POST', body: { code: value } }),
  });
  const add = useMutation({
    mutationFn: (value: string) =>
      api<TmsCode>(`/api/accounts/${account.id}/codes`, { method: 'POST', body: { code: value } }),
    onSuccess: async () => {
      setCode('');
      check.reset();
      await refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (value: string) =>
      api(`/api/accounts/${account.id}/codes/${encodeURIComponent(value)}`, { method: 'DELETE' }),
    onSuccess: () => refresh(),
  });

  const result = check.data && check.data.code === normalized ? check.data : null;
  const canAdd = result !== null && result.found && result.mappedTo === null && !add.isPending;

  function runCheck(e: FormEvent) {
    e.preventDefault();
    add.reset();
    if (isValidTmsCode(normalized)) check.mutate(normalized);
  }

  return (
    <div className="stack">
      <section className="card" aria-labelledby="add-code">
        <h2 id="add-code">Add a TMS code</h2>
        <p className="muted small">
          Shipments of every code on this account appear on its portal. Check a code first: the TMS
          customer name and load count confirm it is the right customer.
        </p>
        <form className="inline-form" onSubmit={runCheck}>
          <label>
            TMS customer code
            <input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="ACME01"
              spellCheck={false}
              autoCapitalize="characters"
            />
          </label>
          <button type="submit" disabled={!isValidTmsCode(normalized) || check.isPending}>
            {check.isPending ? 'Checking…' : 'Check'}
          </button>
        </form>
        <ErrorMessage error={check.error} />

        {result ? (
          <div className={`check-result ${canAdd ? 'ok' : 'bad'}`} aria-live="polite">
            {!result.found ? (
              <p>
                <strong>The TMS has no customer with code {result.code}.</strong> Check the
                spelling.
              </p>
            ) : (
              <>
                <p className="check-name">
                  <span className="muted">TMS customer:</span>{' '}
                  <strong>{result.tmsCustomerName}</strong>
                  {result.tmsActive === false ? (
                    <span className="pill pill-inactive">Inactive in the TMS</span>
                  ) : null}
                </p>
                <p>
                  {plural(result.recentLoads ?? 0, 'load')} with pickup in the last{' '}
                  {result.windowDays} days.
                </p>
                {result.mappedTo ? (
                  <p className="error">
                    {result.mappedTo.id === account.id ? (
                      <>This code is already on this account.</>
                    ) : (
                      <>
                        Already on{' '}
                        <Link to={`/accounts/${result.mappedTo.id}/codes`}>
                          {result.mappedTo.name}
                        </Link>
                        . Remove it there first.
                      </>
                    )}
                  </p>
                ) : (
                  <p className="muted">
                    {result.historyLoad
                      ? 'First time this code is added: its past shipments will be loaded too.'
                      : 'This code was on an account before. Its earlier shipments stay where they are; only new loads come here.'}
                  </p>
                )}
                <button
                  type="button"
                  className="primary"
                  disabled={!canAdd}
                  onClick={() => add.mutate(result.code)}
                >
                  {add.isPending ? 'Adding…' : `Add ${result.code} to ${account.name}`}
                </button>
              </>
            )}
          </div>
        ) : null}
        <ErrorMessage error={add.error} />
      </section>

      <section className="card" aria-labelledby="codes-heading">
        <h2 id="codes-heading">Codes on this account</h2>
        {account.codes.length === 0 ? (
          <p className="muted">No TMS codes yet, so the portal has no shipments.</p>
        ) : (
          <div className="table-wrap flat">
            <table className="data">
              <thead>
                <tr>
                  <th scope="col">Code</th>
                  <th scope="col">TMS customer</th>
                  <th scope="col">Added</th>
                  <th scope="col">Last sync</th>
                  <th scope="col">History</th>
                  <th scope="col">
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {account.codes.map((c) => (
                  <tr key={c.code}>
                    <td className="mono">{c.code}</td>
                    <td>{c.tmsCustomerName ?? '—'}</td>
                    <td>
                      {formatDate(c.addedAt)}
                      <div className="sub">{c.addedBy}</div>
                    </td>
                    <td>
                      {formatDateTime(c.lastSyncedAt)}
                      {c.lastSyncError ? <div className="sub error">{c.lastSyncError}</div> : null}
                    </td>
                    <td>{HISTORY_LABELS[c.backfillStatus]}</td>
                    <td className="actions">
                      <ConfirmAction
                        label="Remove"
                        confirmLabel={`Remove ${c.code}`}
                        onConfirm={() => remove.mutateAsync(c.code)}
                      >
                        <p>
                          Remove <strong>{c.code}</strong>? Shipments already on the portal stay;
                          new loads for this code stop appearing.
                        </p>
                      </ConfirmAction>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <ErrorMessage error={remove.error} />
      </section>
    </div>
  );
}
