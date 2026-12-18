import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { api, ApiError } from './api';
import { type Me } from './types';

const meQuery = {
  queryKey: ['me'],
  queryFn: async (): Promise<Me | null> => {
    try {
      return await api<Me>('/api/auth/me');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return null;
      throw err;
    }
  },
};

export function useMe() {
  return useQuery({ ...meQuery, staleTime: 60_000 });
}

/**
 * Re-reads the session after signing in or setting a password. It must finish before
 * navigating: a cached "signed out" answer would send the user straight back to sign-in.
 */
export function useRefreshMe() {
  const qc = useQueryClient();
  return () => qc.fetchQuery({ ...meQuery, staleTime: 0 });
}

export function useSignOut() {
  const qc = useQueryClient();
  return async () => {
    await api('/api/auth/sign-out', { method: 'POST' }).catch(() => undefined);
    qc.clear();
    window.location.assign('/sign-in');
  };
}

/** Sends signed-out visitors to the sign-in page, then back to where they were going. */
export function RequireAuth({ children, admin = false }: { children: ReactNode; admin?: boolean }) {
  const { data, isLoading } = useMe();
  const location = useLocation();
  if (isLoading) return <div className="page-loading" aria-busy="true" />;
  if (!data) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/sign-in?next=${next}`} replace />;
  }
  if (admin && data.user.role !== 'CUSTOMER_ADMIN') return <Navigate to="/" replace />;
  return <>{children}</>;
}
