import {
  createLocalJWKSet,
  errors,
  exportJWK,
  generateKeyPair,
  SignJWT,
  type JWK,
  type JWTPayload,
} from 'jose';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { ServerLog } from '@/observability/server-log';
import { createAccessTokenVerifier, type AccessTokenVerifier } from '../server/access-token';
import { handleMeRequest, type MeRequestDeps } from '../server/me-handler';

const APP_ID = 'cmx5lad1k011p0gl5c9nqdy0i';
const KID = 'privy-test-key';
const USER_ID = 'did:privy:cmx5user00000000000000000';
const NOW = Math.floor(Date.now() / 1000);

let privateKey: CryptoKey;
let localVerifierFor: (appId: string) => AccessTokenVerifier;

beforeAll(async () => {
  const pair = await generateKeyPair('ES256');
  privateKey = pair.privateKey;
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), kid: KID, alg: 'ES256', use: 'sig' };
  const jwks = createLocalJWKSet({ keys: [jwk] });
  localVerifierFor = (appId) => createAccessTokenVerifier({ appId, jwks });
});

function token(overrides: JWTPayload = {}): Promise<string> {
  const claims = { iss: 'privy.io', aud: APP_ID, sub: USER_ID, sid: 'session-1' };
  return new SignJWT({ ...claims, iat: NOW, exp: NOW + 3600, ...overrides })
    .setProtectedHeader({ alg: 'ES256', kid: KID, typ: 'JWT' })
    .sign(privateKey);
}

function get(authorization?: string): Request {
  const headers = new Headers();
  if (authorization !== undefined) headers.set('authorization', authorization);
  return new Request('http://localhost:3000/api/me', { headers });
}

function setup(overrides: Partial<MeRequestDeps> = {}) {
  const log = vi.fn<ServerLog>();
  const deps: MeRequestDeps = {
    env: { NEXT_PUBLIC_PRIVY_APP_ID: APP_ID },
    verifierFor: localVerifierFor,
    log,
    ...overrides,
  };
  return { deps, log };
}

describe('handleMeRequest: answers', () => {
  it('returns the user for a valid token, and is never cached', async () => {
    const { deps, log } = setup();
    const response = await handleMeRequest(get(`Bearer ${await token()}`), deps);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ userId: USER_ID });
    expect(log).not.toHaveBeenCalled();
  });

  it('answers a request with no token with a bare Bearer challenge, without verifying', async () => {
    const verify = vi.fn<AccessTokenVerifier>();
    const { deps } = setup({ verifierFor: () => verify });
    const response = await handleMeRequest(get(), deps);
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toBe('Bearer');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ error: 'unauthorized' });
    expect(verify).not.toHaveBeenCalled();
  });

  it.each([
    ['a malformed header', () => Promise.resolve('Bearer a b')],
    ['a token for another app', async () => `Bearer ${await token({ aud: 'otherapp' })}`],
    ['an expired token', async () => `Bearer ${await token({ iat: NOW - 7200, exp: NOW - 60 })}`],
  ])('refuses %s with error="invalid_token"', async (_label, header) => {
    const { deps, log } = setup();
    const response = await handleMeRequest(get(await header()), deps);
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toBe('Bearer error="invalid_token"');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ error: 'unauthorized' });
    expect(log).not.toHaveBeenCalled();
  });
});

describe('handleMeRequest: server faults', () => {
  it('returns 503 and logs when the app ID is missing or malformed', async () => {
    const verify = vi.fn<AccessTokenVerifier>();
    const { deps, log } = setup({ env: { NEXT_PUBLIC_PRIVY_APP_ID: 'not-an-app-id' } });
    const response = await handleMeRequest(get(`Bearer ${await token()}`), {
      ...deps,
      verifierFor: () => verify,
    });
    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('30');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ error: 'unavailable' });
    expect(log).toHaveBeenCalledWith('auth.privy_env_invalid');
    expect(verify).not.toHaveBeenCalled();
  });

  it("returns 503 and logs the cause, never the token, when Privy's keys are unreachable", async () => {
    const unreachable = (appId: string) =>
      createAccessTokenVerifier({
        appId,
        jwks: () => Promise.reject(new TypeError('fetch failed')),
      });
    const { deps, log } = setup({ verifierFor: unreachable });
    const sent = await token();
    const response = await handleMeRequest(get(`Bearer ${sent}`), deps);

    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('30');
    const body = await response.text();
    expect(JSON.parse(body)).toEqual({ error: 'unavailable' });
    expect(log).toHaveBeenCalledWith('auth.privy_keys_unavailable', { detail: 'TypeError' });
    expect(JSON.stringify(log.mock.calls)).not.toContain(sent);
    expect(body).not.toContain(sent);
  });

  it("logs the cause's class and code, never response text its message carries", async () => {
    const responseText = '<html>Bad gateway from edge-7: user@example.com</html>';
    const unreachable = (appId: string) =>
      createAccessTokenVerifier({
        appId,
        jwks: () =>
          Promise.reject(new errors.JOSEError(responseText, { cause: new Error(responseText) })),
      });
    const { deps, log } = setup({ verifierFor: unreachable });
    const response = await handleMeRequest(get(`Bearer ${await token()}`), deps);

    expect(response.status).toBe(503);
    expect(log.mock.calls).toEqual([
      ['auth.privy_keys_unavailable', { detail: 'JOSEError (ERR_JOSE_GENERIC)' }],
    ]);
    const logged = JSON.stringify(log.mock.calls);
    for (const part of [responseText, 'Bad gateway', 'edge-7', 'user@example.com']) {
      expect(logged).not.toContain(part);
    }
  });
});
