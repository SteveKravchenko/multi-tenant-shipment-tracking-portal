import { createLocalJWKSet, exportJWK, generateKeyPair, type JWTPayload, SignJWT } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { codeChallenge, GoogleOidc, verifyGoogleIdToken } from './google';

const CLIENT_ID = 'client-123.apps.googleusercontent.com';
const DOMAIN = 'buckeyefreight.com';

let sign: (claims: JWTPayload, opts?: { expiresIn?: string; kid?: string }) => Promise<string>;
let jwks: ReturnType<typeof createLocalJWKSet>;
let otherKeySign: (claims: JWTPayload) => Promise<string>;

beforeAll(async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const other = await generateKeyPair('RS256');
  jwks = createLocalJWKSet({
    keys: [{ ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' }],
  });
  const build = (claims: JWTPayload, expiresIn = '5m') =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setIssuer('https://accounts.google.com')
      .setAudience(CLIENT_ID)
      .setIssuedAt()
      .setExpirationTime(expiresIn);
  sign = (claims, opts) => build(claims, opts?.expiresIn).sign(privateKey);
  otherKeySign = (claims) => build(claims).sign(other.privateKey);
});

const good = {
  sub: '1092837465',
  email: 'Pat.Ops@BuckeyeFreight.com',
  email_verified: true,
  hd: DOMAIN,
  name: 'Pat Ops',
  nonce: 'n-1',
};
const verify = (token: string, nonce = 'n-1') =>
  verifyGoogleIdToken(token, { jwks, clientId: CLIENT_ID, nonce, domain: DOMAIN });

describe('verifyGoogleIdToken', () => {
  it('accepts a verified Workspace account of the company domain', async () => {
    await expect(verify(await sign(good))).resolves.toEqual({
      sub: '1092837465',
      email: 'pat.ops@buckeyefreight.com',
      name: 'Pat Ops',
    });
  });

  it('refuses personal Google accounts and other Workspace domains', async () => {
    const { hd: _hd, ...gmail } = { ...good, email: 'pat@gmail.com' };
    await expect(verify(await sign(gmail))).rejects.toMatchObject({ reason: 'not_allowed' });
    await expect(
      verify(await sign({ ...good, hd: 'otherbroker.com', email: 'pat@otherbroker.com' })),
    ).rejects.toMatchObject({ reason: 'not_allowed' });
    // A company-looking email is not enough without the hd claim.
    const { hd: _h2, ...noHd } = good;
    await expect(verify(await sign(noHd))).rejects.toMatchObject({ reason: 'not_allowed' });
  });

  it('refuses unverified emails', async () => {
    await expect(verify(await sign({ ...good, email_verified: false }))).rejects.toMatchObject({
      reason: 'not_allowed',
    });
  });

  it('refuses a wrong nonce, audience, signature or an expired token', async () => {
    await expect(verify(await sign(good), 'other-nonce')).rejects.toThrow(/nonce/);
    await expect(
      verifyGoogleIdToken(await sign(good), {
        jwks,
        clientId: 'another-client',
        nonce: 'n-1',
        domain: DOMAIN,
      }),
    ).rejects.toMatchObject({ reason: 'failed' });
    await expect(verify(await otherKeySign(good))).rejects.toMatchObject({ reason: 'failed' });
    await expect(verify(await sign(good, { expiresIn: '-10m' }))).rejects.toMatchObject({
      reason: 'failed',
    });
  });
});

describe('GoogleOidc', () => {
  it('asks Google for the code flow with PKCE, nonce and the domain hint', () => {
    const g = new GoogleOidc({ clientId: CLIENT_ID, clientSecret: 's', domain: DOMAIN, jwks });
    const url = new URL(
      g.authorizationUrl({
        state: 'st',
        nonce: 'no',
        codeChallenge: codeChallenge('verifier'),
        redirectUri: 'https://admin.portal.example/api/auth/google/callback',
      }),
    );
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: CLIENT_ID,
      response_type: 'code',
      scope: 'openid email profile',
      state: 'st',
      nonce: 'no',
      code_challenge_method: 'S256',
      code_challenge: codeChallenge('verifier'),
      hd: DOMAIN,
    });
  });

  it('exchanges the code with the PKCE verifier and verifies the returned token', async () => {
    const calls: Array<{ url: string; body: URLSearchParams }> = [];
    const token = await sign(good);
    const fakeFetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: new URLSearchParams(String(init.body)) });
      return new Response(JSON.stringify({ id_token: token }), { status: 200 });
    }) as unknown as typeof fetch;
    const g = new GoogleOidc({
      clientId: CLIENT_ID,
      clientSecret: 'shh',
      domain: DOMAIN,
      jwks,
      fetch: fakeFetch,
    });
    const who = await g.exchange({
      code: 'c',
      codeVerifier: 'v',
      redirectUri: 'https://x/cb',
      nonce: 'n-1',
    });
    expect(who.email).toBe('pat.ops@buckeyefreight.com');
    expect(calls[0]!.url).toBe('https://oauth2.googleapis.com/token');
    expect(Object.fromEntries(calls[0]!.body)).toMatchObject({
      grant_type: 'authorization_code',
      code: 'c',
      code_verifier: 'v',
      redirect_uri: 'https://x/cb',
      client_id: CLIENT_ID,
      client_secret: 'shh',
    });
  });

  it('reports a failed exchange without leaking the response', async () => {
    const fakeFetch = (async () =>
      new Response(JSON.stringify({ error: 'invalid_grant' }), {
        status: 400,
      })) as unknown as typeof fetch;
    const g = new GoogleOidc({
      clientId: CLIENT_ID,
      clientSecret: 's',
      domain: DOMAIN,
      jwks,
      fetch: fakeFetch,
    });
    await expect(
      g.exchange({ code: 'c', codeVerifier: 'v', redirectUri: 'https://x/cb', nonce: 'n' }),
    ).rejects.toMatchObject({ reason: 'failed' });
  });
});
