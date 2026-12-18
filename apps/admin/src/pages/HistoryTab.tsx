import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ErrorMessage, Loading } from '../components/ErrorMessage';
import { useAccountContext } from '../lib/account';
import { api, query } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { type HistoryItem, type HistoryPage } from '../lib/types';

function actor(item: HistoryItem): string {
  if (item.actorType === 'SYSTEM') return 'System';
  const who = item.actorEmail ?? 'unknown';
  return item.actorType === 'STAFF' ? `${who} (staff)` : who;
}

/** The account's change history. The database refuses edits to it, so it cannot be rewritten. */
export function HistoryTab() {
  const { account } = useAccountContext();
  const [page, setPage] = useState(1);
  const history = useQuery({
    queryKey: ['history', account.id, page],
    queryFn: () => api<HistoryPage>(`/api/accounts/${account.id}/history${query({ page })}`),
    placeholderData: (previous) => previous,
  });
  const pages = history.data
    ? Math.max(1, Math.ceil(history.data.total / history.data.pageSize))
    : 1;

  return (
    <section className="card" aria-labelledby="history-heading">
      <h2 id="history-heading">History</h2>
      <p className="muted small">
        Every change to this account, by staff or by the customer’s admins. Newest first.
      </p>
      {history.isPending ? <Loading /> : null}
      <ErrorMessage error={history.error} />
      {history.data ? (
        history.data.items.length === 0 ? (
          <p className="muted">No changes yet.</p>
        ) : (
          <ol className="history">
            {history.data.items.map((e) => (
              <li key={e.id}>
                <time dateTime={e.at}>{formatDateTime(e.at)}</time>
                <span className="history-summary">{e.summary}</span>
                <span className="sub">{actor(e)}</span>
              </li>
            ))}
          </ol>
        )
      ) : null}
      {pages > 1 ? (
        <div className="pagination">
          <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Newer
          </button>
          <span className="muted">
            Page {page} of {pages}
          </span>
          <button type="button" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            Older
          </button>
        </div>
      ) : null}
    </section>
  );
}
