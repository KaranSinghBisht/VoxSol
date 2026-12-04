import {
  CompactSign,
  createLocalJWKSet,
  errors,
  exportJWK,
  exportSPKI,
  generateKeyPair,
  SignJWT,
  type JWK,
  type JWTHeaderParameters,
  type JWTPayload,
  type JWTVerifyGetKey,
} from 'jose';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  createAccessTokenVerifier,
  MAX_TOKEN_LENGTH,
  type AccessTokenVerifier,
} from '../server/access-token';

const APP_ID = 'cmx5lad1k011p0gl5c9nqdy0i';
const KID = 'privy-test-key';
const USER_ID = 'did:privy:cmx5user00000000000000000';
const SESSION_ID = 'cmx5session0000000000000000';
const HEADER: JWTHeaderParameters = { alg: 'ES256', kid: KID, typ: 'JWT' };

let privateKey: CryptoKey;
let publicJwk: JWK;
let publicKeyPem: string;
let verify: AccessTokenVerifier;

beforeAll(async () => {
  const pair = await generateKeyPair('ES256');
  privateKey = pair.privateKey;
  publicJwk = { ...(await exportJWK(pair.publicKey)), kid: KID, alg: 'ES256', use: 'sig' };
  publicKeyPem = await exportSPKI(pair.publicKey);
  verify = createAccessTokenVerifier({
    appId: APP_ID,
    jwks: createLocalJWKSet({ keys: [publicJwk] }),
  });
});

const nowSeconds = () => Math.floor(Date.now() / 1000);

/** Claims shaped like a Privy access token. Override a claim with undefined to drop it. */
function claims(overrides: JWTPayload = {}): JWTPayload {
  const iat = nowSeconds();
  return {
    iss: 'privy.io',
    aud: APP_ID,
    sub: USER_ID,
    sid: SESSION_ID,
    iat,
    exp: iat + 3600,
    ...overrides,
  };
}

function sign(
  payload: JWTPayload = claims(),
  header: JWTHeaderParameters = HEADER,
  key: CryptoKey | Uint8Array = privateKey,
): Promise<string> {
  return new SignJWT(payload).setProtectedHeader(header).sign(key);
}

const base64url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** A key source that always fails with `error`. */
function rejected(error: Error): JWTVerifyGetKey {
  return () => Promise.reject(error);
}

describe('createAccessTokenVerifier: valid tokens', () => {
  it('accepts a Privy access token and returns the user and session', async () => {
    expect(await verify(await sign())).toEqual({
      ok: true,
      userId: USER_ID,
      sessionId: SESSION_ID,
    });
  });

  it('accepts a token that expired within the 5 second clock tolerance', async () => {
    const result = await verify(await sign(claims({ exp: nowSeconds() - 2 })));
    expect(result.ok).toBe(true);
  });
});

describe('createAccessTokenVerifier: tokens Privy did not issue for this app', () => {
  it('rejects the wrong issuer', async () => {
    expect(await verify(await sign(claims({ iss: 'evil.example' })))).toEqual({
      ok: false,
      reason: 'invalid',
    });
  });

  it('rejects the wrong audience', async () => {
    const token = await sign(claims({ aud: 'cmx5otherapp000000000000000' }));
    expect(await verify(token)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('rejects a token signed by another key under the same kid', async () => {
    const forger = await generateKeyPair('ES256');
    const token = await sign(claims(), HEADER, forger.privateKey);
    expect(await verify(token)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('rejects a kid that is not in the key set', async () => {
    const token = await sign(claims(), { ...HEADER, kid: 'unknown-key' });
    expect(await verify(token)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('rejects alg none', async () => {
    const token = `${base64url({ alg: 'none', typ: 'JWT' })}.${base64url(claims())}.`;
    expect(await verify(token)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('rejects HS256 signed with the public key as the secret (algorithm confusion)', async () => {
    const secret = new TextEncoder().encode(publicKeyPem);
    const token = await sign(claims(), { alg: 'HS256', kid: KID, typ: 'JWT' }, secret);
    expect(await verify(token)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('rejects a token without typ JWT', async () => {
    const token = await sign(claims(), { alg: 'ES256', kid: KID });
    expect(await verify(token)).toEqual({ ok: false, reason: 'invalid' });
  });
});

describe('createAccessTokenVerifier: time claims', () => {
  it('reports an expired token as expired', async () => {
    const token = await sign(claims({ iat: nowSeconds() - 7200, exp: nowSeconds() - 60 }));
    expect(await verify(token)).toEqual({ ok: false, reason: 'expired' });
  });

  it('allows no more than 5 seconds of clock skew', async () => {
    const token = await sign(claims({ exp: nowSeconds() - 10 }));
    expect(await verify(token)).toEqual({ ok: false, reason: 'expired' });
  });

  it('rejects a token that is not valid yet (nbf in the future)', async () => {
    const token = await sign(claims({ nbf: nowSeconds() + 60 }));
    expect(await verify(token)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('rejects a token without exp, which would never expire', async () => {
    const token = await sign(claims({ exp: undefined }));
    expect(await verify(token)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('rejects a token without iat', async () => {
    const token = await sign(claims({ iat: undefined }));
    expect(await verify(token)).toEqual({ ok: false, reason: 'invalid' });
  });
});

describe('createAccessTokenVerifier: identity claims', () => {
  it.each([
    ['a missing sub', { sub: undefined }],
    ['a sub that is not a DID', { sub: 'user-123' }],
    ['a DID from another issuer', { sub: 'did:example:123' }],
    ['a bare Privy DID prefix', { sub: 'did:privy:' }],
    ['a missing sid', { sid: undefined }],
    ['an empty sid', { sid: '' }],
    ['a numeric sid', { sid: 42 }],
  ])('rejects %s', async (_label, overrides) => {
    expect(await verify(await sign(claims(overrides)))).toEqual({ ok: false, reason: 'invalid' });
  });
});

describe('createAccessTokenVerifier: malformed and oversized tokens', () => {
  it('reports an empty token as missing', async () => {
    expect(await verify('')).toEqual({ ok: false, reason: 'missing' });
  });

  it.each([
    ['plain text', 'not-a-token'],
    ['three empty parts', '..'],
    ['two parts', `${base64url(HEADER)}.${base64url(claims())}`],
    ['four parts', 'a.b.c.d'],
    ['a header that is not JSON', `bm90IGpzb24.${base64url(claims())}.c2ln`],
  ])('rejects %s', async (_label, token) => {
    expect(await verify(token)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('rejects a correctly signed payload that is not JSON', async () => {
    // Signed with the real key, so the refusal comes from claims parsing, not the signature.
    const token = await new CompactSign(new TextEncoder().encode('not json'))
      .setProtectedHeader(HEADER)
      .sign(privateKey);
    expect(await verify(token)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('rejects a correctly signed token over 4096 characters without checking it', async () => {
    const token = await sign(claims({ padding: 'x'.repeat(MAX_TOKEN_LENGTH) }));
    expect(token.length).toBeGreaterThan(MAX_TOKEN_LENGTH);
    expect(await verify(token)).toEqual({ ok: false, reason: 'invalid' });
  });
});

describe('createAccessTokenVerifier: key source failures', () => {
  it.each([
    ['a network error', new TypeError('fetch failed'), 'TypeError'],
    [
      'a network error with a system code',
      new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }),
      'TypeError (ECONNRESET)',
    ],
    ['a timeout', new errors.JWKSTimeout(), 'JWKSTimeout (ERR_JWKS_TIMEOUT)'],
    ['a malformed key set', new errors.JWKSInvalid(), 'JWKSInvalid (ERR_JWKS_INVALID)'],
    ['a non-200 response', new errors.JOSEError('Expected 200 OK'), 'JOSEError (ERR_JOSE_GENERIC)'],
  ])('reports %s as unavailable, naming the cause', async (_label, error, detail) => {
    const verifyWith = createAccessTokenVerifier({ appId: APP_ID, jwks: rejected(error) });
    expect(await verifyWith(await sign())).toEqual({ ok: false, reason: 'unavailable', detail });
  });

  it("never puts the cause's message in the detail", async () => {
    const body = '<html>502 from upstream: user@example.com eyJleaked</html>';
    const error = new errors.JOSEError(body, { cause: new SyntaxError(body) });
    const verifyWith = createAccessTokenVerifier({ appId: APP_ID, jwks: rejected(error) });
    const result = await verifyWith(await sign());
    expect(result).toEqual({
      ok: false,
      reason: 'unavailable',
      detail: 'JOSEError (ERR_JOSE_GENERIC)',
    });
    expect(JSON.stringify(result)).not.toContain('upstream');
  });

  it('rejects a token when the key set has two keys under its kid', async () => {
    const twin = await generateKeyPair('ES256');
    const twinJwk = { ...(await exportJWK(twin.publicKey)), kid: KID, alg: 'ES256', use: 'sig' };
    const verifyWith = createAccessTokenVerifier({
      appId: APP_ID,
      jwks: createLocalJWKSet({ keys: [publicJwk, twinJwk] }),
    });
    expect(await verifyWith(await sign())).toEqual({ ok: false, reason: 'invalid' });
  });

  it('rejects a malformed token before asking for keys', async () => {
    const jwks = vi.fn<JWTVerifyGetKey>(rejected(new TypeError('fetch failed')));
    const verifyWith = createAccessTokenVerifier({ appId: APP_ID, jwks });
    expect(await verifyWith(`${base64url({ alg: 'none' })}.${base64url(claims())}.`)).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(jwks).not.toHaveBeenCalled();
  });
});

describe("createAccessTokenVerifier: Privy's JWKS, the default key source", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // The URL is the one Privy's own server SDK uses (@privy-io/node 0.42.0,
  // lib/auth.js), checked against the live endpoint on 3 Dec 2026.
  it('fetches the keys for the app from api.privy.io once and caches them', async () => {
    const appId = 'remote0000000000000000001';
    const fetchMock = vi.fn<typeof fetch>(() =>
      Promise.resolve(Response.json({ keys: [publicJwk] })),
    );
    vi.stubGlobal('fetch', fetchMock);
    const token = await sign(claims({ aud: appId }));

    expect((await createAccessTokenVerifier({ appId })(token)).ok).toBe(true);
    expect((await createAccessTokenVerifier({ appId })(token)).ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      `https://api.privy.io/v1/apps/${appId}/jwks.json`,
      expect.objectContaining({ method: 'GET', redirect: 'manual' }),
    );
  });

  it('reports a network failure as unavailable', async () => {
    const appId = 'remote0000000000000000002';
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('fetch failed')));
    const result = await createAccessTokenVerifier({ appId })(await sign(claims({ aud: appId })));
    expect(result).toEqual({ ok: false, reason: 'unavailable', detail: 'TypeError' });
  });

  it('reports an error response as unavailable', async () => {
    const appId = 'remote0000000000000000003';
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('down', { status: 503 })));
    const result = await createAccessTokenVerifier({ appId })(await sign(claims({ aud: appId })));
    expect(result).toMatchObject({ ok: false, reason: 'unavailable' });
  });
});

describe("createAccessTokenVerifier: how long Privy's keys are cached", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('refetches for an unknown kid only after the 10 minute cooldown', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const appId = 'remote0000000000000000004';
    const rotated = await generateKeyPair('ES256');
    const rotatedJwk = { ...(await exportJWK(rotated.publicKey)), kid: 'rotated', alg: 'ES256' };
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ keys: [publicJwk] }))
      .mockResolvedValue(Response.json({ keys: [publicJwk, rotatedJwk] }));
    vi.stubGlobal('fetch', fetchMock);
    const verifyRemote = createAccessTokenVerifier({ appId });
    const header = { ...HEADER, kid: 'rotated' };
    const rotatedToken = await sign(claims({ aud: appId }), header, rotated.privateKey);

    expect((await verifyRemote(await sign(claims({ aud: appId })))).ok).toBe(true);
    expect(await verifyRemote(rotatedToken)).toEqual({ ok: false, reason: 'invalid' });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    vi.setSystemTime(Date.now() + 11 * 60 * 1000);
    expect((await verifyRemote(rotatedToken)).ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('reports unavailable when hour-old keys cannot be refreshed', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const appId = 'remote0000000000000000005';
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ keys: [publicJwk] }))
      .mockRejectedValue(new TypeError('fetch failed'));
    vi.stubGlobal('fetch', fetchMock);
    const verifyRemote = createAccessTokenVerifier({ appId });

    expect((await verifyRemote(await sign(claims({ aud: appId })))).ok).toBe(true);
    vi.setSystemTime(Date.now() + 61 * 60 * 1000);
    expect(await verifyRemote(await sign(claims({ aud: appId })))).toEqual({
      ok: false,
      reason: 'unavailable',
      detail: 'TypeError',
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
