/**
 * Checks that the legacy portal address answers with a permanent redirect to the new portal,
 * keeping the path and query, as configured with LEGACY_HOSTS / LEGACY_REDIRECT_SLUG.
 */
export const DEFAULT_REDIRECT_PATHS = ['/', '/sign-in', '/shipments/48213?tab=documents'];

export interface RedirectResult {
  path: string;
  ok: boolean;
  detail: string;
}

export async function checkLegacyRedirect(
  from: string,
  to: string,
  paths: string[] = DEFAULT_REDIRECT_PATHS,
  fetchImpl: typeof fetch = fetch,
): Promise<RedirectResult[]> {
  const origin = new URL(from).origin;
  const target = new URL(to).origin;
  const results: RedirectResult[] = [];
  for (const path of paths.length ? paths : DEFAULT_REDIRECT_PATHS) {
    try {
      const res = await fetchImpl(`${origin}${path}`, { redirect: 'manual' });
      const location = res.headers.get('location');
      const expected = `${target}${path}`;
      const ok = res.status === 301 && location === expected;
      results.push({
        path,
        ok,
        detail: ok
          ? `301 -> ${location}`
          : `expected 301 to ${expected}, got ${res.status}${location ? ` to ${location}` : ''}`,
      });
    } catch (err) {
      results.push({ path, ok: false, detail: `request failed: ${(err as Error).message}` });
    }
  }
  return results;
}
