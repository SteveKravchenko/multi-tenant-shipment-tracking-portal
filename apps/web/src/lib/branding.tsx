import { createContext, type ReactNode, useContext, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, ApiError } from './api';
import { type Branding } from './types';

const BrandingContext = createContext<Branding | null>(null);

/** Loads the portal's branding (before sign-in) and applies the accent color everywhere. */
export function BrandingProvider({ children }: { children: ReactNode }) {
  const { data, isError } = useQuery({
    queryKey: ['branding'],
    queryFn: () => api<Branding>('/api/branding'),
    staleTime: 5 * 60_000,
    // 'Not a portal' is final; only network and server errors are worth one more try.
    retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 2,
  });

  useEffect(() => {
    if (!data) return;
    document.documentElement.style.setProperty('--accent', data.accentColor);
    document.title = `${data.name} shipment tracking`;
  }, [data]);

  if (isError) {
    return (
      <main className="center-page">
        <div className="card narrow">
          <h1>Portal not found</h1>
          <p>We could not find a shipment tracking portal at this address.</p>
        </div>
      </main>
    );
  }
  if (!data) return <div className="page-loading" aria-busy="true" />;
  return <BrandingContext.Provider value={data}>{children}</BrandingContext.Provider>;
}

export function useBranding(): Branding {
  const value = useContext(BrandingContext);
  if (!value) throw new Error('useBranding outside BrandingProvider');
  return value;
}
