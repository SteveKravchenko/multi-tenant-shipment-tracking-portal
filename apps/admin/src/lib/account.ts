import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useOutletContext } from 'react-router-dom';
import { api } from './api';
import { type AccountDetail } from './types';

export const accountKey = (id: string) => ['account', id];

export function useAccount(id: string) {
  return useQuery({
    queryKey: accountKey(id),
    queryFn: () => api<AccountDetail>(`/api/accounts/${id}`),
  });
}

/** After a change: refresh the account, its list row, and its history. */
export function useRefreshAccount(id: string) {
  const qc = useQueryClient();
  return async (updated?: AccountDetail) => {
    if (updated) qc.setQueryData(accountKey(id), updated);
    await Promise.all([
      updated ? undefined : qc.invalidateQueries({ queryKey: accountKey(id) }),
      qc.invalidateQueries({ queryKey: ['accounts'] }),
      qc.invalidateQueries({ queryKey: ['history', id] }),
    ]);
  };
}

export function useAccountContext() {
  return useOutletContext<{ account: AccountDetail }>();
}
