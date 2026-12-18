import { createHash } from 'node:crypto';
import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from 'jose';

/** Who signed in, after every check passed. */
export interface StaffIdentity {
  sub: string;
  email: string;
  name: string | null;
}

/** Why a Google sign-in was refused; shown to staff as a short message. */
export class StaffSignInError extends Error {
  constructor(
    readonly reason: 'not_allowed' | 'failed',
    message: string,
  ) {
    super(message);
  }
}

export interface GoogleSignIn {
  authorizationUrl(p: {
    state: string;
    nonce: string;
    codeChallenge: string;
    redirectUri: string;
  }): string;
  /** Trades the authorization code for a verified identity on the company domain. */
  exchange(p: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
    nonce: string;
  }): Promise<StaffIdentity>;
}

export const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

/** PKCE S256 challenge for a verifier. */
export function codeChallenge(verifier: string): string {
  return createHash('sha256').update(verifier).digest('base64url');
}

/**
 * Checks a Google ID token: signature (Google's keys), issuer, audience, expiry, nonce, a
 * verified email, and the Workspace domain. The `hd` claim is what proves a Workspace
 * account of the company domain: personal Gmail accounts have none, and the email alone is
 * not enough.
 */
export async function verifyGoogleIdToken(
  idToken: string,
  opts: { jwks: JWTVerifyGetKey; clientId: string; nonce: string; domain: string },
): Promise<StaffIdentity> {
  let payload;
  try {
    ({ payload } = await jwtVerify(idToken, opts.jwks, {
      issuer: GOOGLE_ISSUERS,
      audience: opts.clientId,
      clockTolerance: 60,
    }));
  } catch (err) {
    throw new StaffSignInError('failed', `ID token rejected: ${(err as Error).message}`);
  }
  if (payload.nonce !== opts.nonce) throw new StaffSignInError('failed', 'nonce mismatch');
  const email = typeof payload.email === 'string' ? payload.email.toLowerCase() : '';
  const domain = opts.domain.toLowerCase();
  if (payload.email_verified !== true || !email) {
    throw new StaffSignInError('not_allowed', 'email not verified');
  }
  if (payload.hd !== domain || !email.endsWith(`@${domain}`)) {
    throw new StaffSignInError('not_allowed', `not a ${domain} Workspace account`);
  }
  if (typeof payload.sub !== 'string' || !payload.sub) {
    throw new StaffSignInError('failed', 'no subject');
  }
  return { sub: payload.sub, email, name: typeof payload.name === 'string' ? payload.name : null };
}

export interface GoogleOidcOptions {
  clientId: string;
  clientSecret: string;
  domain: string;
  fetch?: typeof fetch;
  jwks?: JWTVerifyGetKey;
  authEndpoint?: string;
  tokenEndpoint?: string;
}

/** Authorization-code flow with PKCE against Google. */
export class GoogleOidc implements GoogleSignIn {
  private readonly jwks: JWTVerifyGetKey;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: GoogleOidcOptions) {
    this.jwks =
      opts.jwks ?? createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
    this.fetchImpl = opts.fetch ?? fetch;
  }

  authorizationUrl(p: {
    state: string;
    nonce: string;
    codeChallenge: string;
    redirectUri: string;
  }): string {
    const url = new URL(this.opts.authEndpoint ?? 'https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({
      client_id: this.opts.clientId,
      redirect_uri: p.redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state: p.state,
      nonce: p.nonce,
      code_challenge: p.codeChallenge,
      code_challenge_method: 'S256',
      // Only a hint for Google's account chooser; the hd claim is checked on the token.
      hd: this.opts.domain,
      prompt: 'select_account',
    }).toString();
    return url.toString();
  }

  async exchange(p: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
    nonce: string;
  }): Promise<StaffIdentity> {
    const res = await this.fetchImpl(
      this.opts.tokenEndpoint ?? 'https://oauth2.googleapis.com/token',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: p.code,
          code_verifier: p.codeVerifier,
          redirect_uri: p.redirectUri,
          client_id: this.opts.clientId,
          client_secret: this.opts.clientSecret,
        }),
        signal: AbortSignal.timeout(10_000),
      },
    );
    const body = (await res.json().catch(() => ({}))) as { id_token?: unknown; error?: unknown };
    if (!res.ok || typeof body.id_token !== 'string') {
      throw new StaffSignInError(
        'failed',
        `token exchange failed (${res.status} ${String(body.error ?? '')})`,
      );
    }
    return verifyGoogleIdToken(body.id_token, {
      jwks: this.jwks,
      clientId: this.opts.clientId,
      nonce: p.nonce,
      domain: this.opts.domain,
    });
  }
}
