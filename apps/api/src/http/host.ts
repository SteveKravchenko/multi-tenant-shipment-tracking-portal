import { isValidSlug } from '@portal/shared';

export type HostKind =
  { kind: 'admin' } | { kind: 'tenant'; slug: string } | { kind: 'legacy' } | { kind: 'unknown' };

/** Lower-cases the Host header and removes the port and any trailing dot. */
export function normalizeHost(rawHost: string | undefined): string {
  if (!rawHost) return '';
  let host = rawHost.trim().toLowerCase();
  // Strip the port (IPv6 literals are never portal hosts, so a simple split is enough).
  const colon = host.lastIndexOf(':');
  if (colon > -1 && !host.includes(']')) host = host.slice(0, colon);
  if (host.endsWith('.')) host = host.slice(0, -1);
  return host;
}

/**
 * Decides which application a request is for, from the Host header alone:
 *   admin.<base>   -> staff admin dashboard
 *   <slug>.<base>  -> a customer portal (if the slug is well-formed)
 *   legacy host    -> redirect to the first customer's new address
 *   anything else  -> "Portal not found"
 */
export function classifyHost(
  rawHost: string | undefined,
  baseDomain: string,
  legacyHosts: readonly string[] = [],
): HostKind {
  const host = normalizeHost(rawHost);
  if (!host) return { kind: 'unknown' };
  if (host === `admin.${baseDomain}`) return { kind: 'admin' };
  if (legacyHosts.includes(host)) return { kind: 'legacy' };

  const suffix = `.${baseDomain}`;
  if (!host.endsWith(suffix)) return { kind: 'unknown' };
  const label = host.slice(0, -suffix.length);
  // One label only: a.b.ourportaldomain.com is never a portal.
  if (!label || label.includes('.')) return { kind: 'unknown' };
  // Reserved names (www, api, ...) fail validation and are never looked up.
  if (!isValidSlug(label)) return { kind: 'unknown' };
  return { kind: 'tenant', slug: label };
}
