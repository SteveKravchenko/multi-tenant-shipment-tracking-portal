import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './api';
import { type AuthOptions, type Me } from './types';

export const meQuery = {
  queryKey: ['me'],
  queryFn: async (): Promise<Me | null> => {
    try {
      return await api<Me>('/api/me');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return null;
      throw err;
    }
  },
};

/** The signed-in staff member, or null. */
export function useMe() {
  return useQuery({ ...meQuery, staleTime: 60_000 });
}

/** Fetches "me" again, ignoring the cache (after signing in). */
export function useRefreshMe() {
  const qc = useQueryClient();
  return () => qc.fetchQuery({ ...meQuery, staleTime: 0 });
}

export function useAuthOptions() {
  return useQuery({
    queryKey: ['auth-options'],
    queryFn: () => api<AuthOptions>('/api/auth/options'),
    staleTime: Infinity,
  });
}

export function useSignOut() {
  const qc = useQueryClient();
  return async () => {
    await api('/api/auth/sign-out', { method: 'POST' }).catch(() => undefined);
    qc.clear();
    qc.setQueryData(meQuery.queryKey, null);
  };
}
