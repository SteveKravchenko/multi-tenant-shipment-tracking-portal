import {
  codeChallenge,
  type GoogleSignIn,
  type StaffIdentity,
  StaffSignInError,
} from '../src/staff/google';

/**
 * Stands in for Google. `authorizationUrl` records what the app asked for; `exchange`
 * accepts a code only with the PKCE verifier and nonce that belong to that request, and
 * returns the identity registered for the code (as Google would after its own checks).
 */
export class FakeGoogle implements GoogleSignIn {
  readonly requests: Array<{
    state: string;
    nonce: string;
    codeChallenge: string;
    redirectUri: string;
  }> = [];
  private readonly codes = new Map<
    string,
    { identity: StaffIdentity | Error; nonce: string; challenge: string }
  >();

  authorizationUrl(p: {
    state: string;
    nonce: string;
    codeChallenge: string;
    redirectUri: string;
  }) {
    this.requests.push(p);
    return `https://accounts.google.test/auth?state=${encodeURIComponent(p.state)}`;
  }

  /** What Google does after the person picks an account: a code bound to the last request. */
  approve(identity: StaffIdentity | Error): { code: string; state: string } {
    const last = this.requests.at(-1);
    if (!last) throw new Error('no authorization request yet');
    const code = `code-${this.codes.size + 1}-${Math.random().toString(36).slice(2)}`;
    this.codes.set(code, { identity, nonce: last.nonce, challenge: last.codeChallenge });
    return { code, state: last.state };
  }

  async exchange(p: { code: string; codeVerifier: string; redirectUri: string; nonce: string }) {
    const entry = this.codes.get(p.code);
    this.codes.delete(p.code);
    if (!entry) throw new StaffSignInError('failed', 'unknown code');
    if (codeChallenge(p.codeVerifier) !== entry.challenge) {
      throw new StaffSignInError('failed', 'PKCE verifier mismatch');
    }
    if (p.nonce !== entry.nonce) throw new StaffSignInError('failed', 'nonce mismatch');
    if (entry.identity instanceof Error) throw entry.identity;
    return entry.identity;
  }
}
