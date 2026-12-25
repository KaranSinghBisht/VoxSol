import { describe, expect, it } from 'vitest';
import { readCapped } from '../capped-read';
import type { OAuthStore } from '../store';
import { tokenEndpoint } from '../token-endpoint';
import {
  approvedCode,
  connected,
  exchangeRequest,
  issued,
  oauthParts,
  type OAuthParts,
} from './harness';
import { modernRequest } from './mcp-client';
import { CLAUDE, CLAUDE_CODE, CONFIG, formPost, pkce } from './support';

async function codeFor(parts: OAuthParts, scopes?: readonly ('read' | 'propose')[]) {
  const { verifier, challenge } = pkce();
  const { code, grant } = await approvedCode(parts.store, CLAUDE, challenge, scopes);
  return { code, verifier, grant };
}

async function errorOf(response: Response): Promise<[number, unknown]> {
  return [response.status, await response.json()];
}

/** Whether a grant's tokens still work: a tools/list through /mcp with its access token. */
async function works(parts: OAuthParts, accessToken: string): Promise<boolean> {
  return (await parts.mcp(modernRequest(accessToken, 'tools/list'))).status === 200;
}

describe('POST /oauth/token: the code exchange', () => {
  it('issues opaque tokens for the granted scopes, never cached, and keeps only their hashes', async () => {
    const parts = oauthParts();
    const { code, verifier } = await codeFor(parts);
    const response = await tokenEndpoint(exchangeRequest(CLAUDE, code, verifier), parts.tokenDeps);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const tokens = await issued(response);
    expect(tokens).toEqual({
      access_token: expect.stringMatching(/^vxs_at_[A-Za-z0-9_-]{43}$/) as unknown,
      token_type: 'Bearer',
      expires_in: 600,
      refresh_token: expect.stringMatching(/^vxs_rt_[A-Za-z0-9_-]{43}$/) as unknown,
      scope: 'read propose',
    });
    expect(parts.dump()).not.toContain(tokens.access_token);
    expect(parts.dump()).not.toContain(tokens.refresh_token);
    expect(parts.dump()).not.toContain(code);
    expect(await works(parts, tokens.access_token)).toBe(true);
  });

  it('issues Claude Code its tokens on the loopback port it used', async () => {
    const parts = oauthParts();
    const { tokens } = await connected(parts, CLAUDE_CODE);
    expect(await works(parts, tokens.access_token)).toBe(true);
  });

  it.each([
    ['a wrong verifier (an intercepted code)', { code_verifier: pkce().verifier }, 'invalid_grant'],
    ['another client', { client_id: CLAUDE_CODE.clientId }, 'invalid_grant'],
    ['another redirect URI', { redirect_uri: 'https://claude.ai/api/mcp/other' }, 'invalid_grant'],
    ['the app API as resource', { resource: 'https://voxsol.app/api' }, 'invalid_target'],
  ])('refuses %s, uses the code up and revokes its grant', async (_name, extra, error) => {
    const parts = oauthParts();
    const { code, verifier, grant } = await codeFor(parts);
    const bad = await tokenEndpoint(
      exchangeRequest(CLAUDE, code, verifier, extra),
      parts.tokenDeps,
    );
    expect(await errorOf(bad)).toEqual([400, { error }]);
    expect(await parts.store.listGrants(grant.userId)).toEqual([]);
    expect(await parts.store.listConnectionEvents(grant.userId, 5)).toMatchObject([
      { kind: 'revoked', by: 'mismatch', connected: false },
    ]);
    const retry = await tokenEndpoint(exchangeRequest(CLAUDE, code, verifier), parts.tokenDeps);
    expect(await errorOf(retry)).toEqual([400, { error: 'invalid_grant' }]);
  });

  it('answers a second use of a code by revoking the tokens the first use issued', async () => {
    const parts = oauthParts();
    const { code, verifier } = await codeFor(parts);
    const first = await issued(
      await tokenEndpoint(exchangeRequest(CLAUDE, code, verifier), parts.tokenDeps),
    );
    const again = await tokenEndpoint(exchangeRequest(CLAUDE, code, verifier), parts.tokenDeps);
    expect(await errorOf(again)).toEqual([400, { error: 'invalid_grant' }]);
    expect(await works(parts, first.access_token)).toBe(false);
  });

  it('logs a reused or mismatched code by its grant ID, never by the code', async () => {
    const parts = oauthParts();
    const { code, verifier, grant } = await codeFor(parts);
    await tokenEndpoint(exchangeRequest(CLAUDE, code, verifier), parts.tokenDeps);
    await tokenEndpoint(exchangeRequest(CLAUDE, code, verifier), parts.tokenDeps);
    expect(parts.tokenLog.mock.calls).toEqual([['mcp.code_reused', { grantId: grant.id }]]);
    const other = await codeFor(parts);
    const wrong = exchangeRequest(CLAUDE, other.code, pkce().verifier);
    await tokenEndpoint(wrong, parts.tokenDeps);
    expect(parts.tokenLog).toHaveBeenLastCalledWith('mcp.code_mismatch', {
      grantId: other.grant.id,
    });
    expect(JSON.stringify(parts.tokenLog.mock.calls)).not.toContain('vxs_');
  });

  it('issues nothing when the user revokes the grant between redeeming the code and saving tokens', async () => {
    const parts = oauthParts();
    const { code, verifier, grant } = await codeFor(parts);
    // The store as it would behave if Revoke landed in between: the code redeems, then the grant is gone.
    const racing: OAuthStore = {
      ...parts.store,
      redeemCode: async (hash) => {
        const redeemed = await parts.store.redeemCode(hash);
        await parts.store.revokeGrantForUser(grant.userId, grant.id);
        return redeemed;
      },
    };
    const response = await tokenEndpoint(exchangeRequest(CLAUDE, code, verifier), {
      ...parts.tokenDeps,
      store: racing,
    });
    expect(await errorOf(response)).toEqual([400, { error: 'invalid_grant' }]);
  });

  it('refuses a code after its minute', async () => {
    const parts = oauthParts();
    const { code, verifier } = await codeFor(parts);
    parts.clock.advance(CONFIG.lifetimes.codeSeconds);
    const late = await tokenEndpoint(exchangeRequest(CLAUDE, code, verifier), parts.tokenDeps);
    expect(await errorOf(late)).toEqual([400, { error: 'invalid_grant' }]);
  });

  it('refuses a code from a grant the user revoked before it was exchanged', async () => {
    const parts = oauthParts();
    const { code, verifier, grant } = await codeFor(parts);
    await parts.store.revokeGrantForUser(grant.userId, grant.id);
    const response = await tokenEndpoint(exchangeRequest(CLAUDE, code, verifier), parts.tokenDeps);
    expect(await errorOf(response)).toEqual([400, { error: 'invalid_grant' }]);
  });
});

describe('POST /oauth/token: what it refuses to read', () => {
  /** A complete exchange with a code nobody issued: on its own, read fine and refused as invalid_grant. */
  const fields = {
    grant_type: 'authorization_code',
    code: `vxs_ac_${'A'.repeat(43)}`,
    redirect_uri: CLAUDE.redirectUri,
    code_verifier: pkce().verifier,
    client_id: CLAUDE.clientId,
  };

  it('reads a complete form (the control for the refusals below)', async () => {
    const response = await tokenEndpoint(
      formPost(CONFIG.endpoints.token, fields),
      oauthParts().tokenDeps,
    );
    expect(await errorOf(response)).toEqual([400, { error: 'invalid_grant' }]);
  });

  it.each([
    [
      'JSON instead of a form',
      new Request(CONFIG.endpoints.token, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(fields),
      }),
    ],
    ['a client secret', formPost(CONFIG.endpoints.token, { ...fields, client_secret: 's' })],
    [
      'basic authentication',
      new Request(CONFIG.endpoints.token, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          authorization: 'Basic eDp5',
        },
        body: new URLSearchParams(fields).toString(),
      }),
    ],
    [
      'a name sent twice',
      new Request(CONFIG.endpoints.token, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `${new URLSearchParams(fields).toString()}&client_id=${encodeURIComponent(CLAUDE_CODE.clientId)}`,
      }),
    ],
    [
      'a body over 4 KiB',
      formPost(CONFIG.endpoints.token, { ...fields, code_verifier: 'v'.repeat(5000) }),
    ],
    ['a GET', new Request(`${CONFIG.endpoints.token}?grant_type=authorization_code`)],
  ])('%s: invalid_request', async (_name, request) => {
    expect(await errorOf(await tokenEndpoint(request, oauthParts().tokenDeps))).toEqual([
      400,
      { error: 'invalid_request' },
    ]);
  });

  it('refuses a declared length over the cap before reading a byte', async () => {
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>(
      {
        pull: (controller) => {
          pulled += 1;
          controller.enqueue(new TextEncoder().encode('a=b'));
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const declared = { headers: new Headers({ 'content-length': '4097' }), body };
    expect(await readCapped(declared, 4096, new AbortController().signal)).toBe('too_large');
    expect(pulled).toBe(0);
  });

  it('gives up on a body that stops arriving once the deadline passes', async () => {
    const deadline = new AbortController();
    const body = new ReadableStream<Uint8Array>({
      start: (controller) => {
        controller.enqueue(new TextEncoder().encode('grant_type=refresh'));
        deadline.abort();
      },
    });
    const stalled = { headers: new Headers(), body };
    expect(await readCapped(stalled, 4096, deadline.signal)).toBe('timed_out');
  });

  it('refuses other grant types, the client-credentials and password ones among them', async () => {
    for (const grantType of [
      'client_credentials',
      'password',
      'urn:ietf:params:oauth:grant-type:jwt-bearer',
    ]) {
      const request = formPost(CONFIG.endpoints.token, {
        grant_type: grantType,
        client_id: CLAUDE.clientId,
      });
      expect(await errorOf(await tokenEndpoint(request, oauthParts().tokenDeps))).toEqual([
        400,
        { error: 'unsupported_grant_type' },
      ]);
    }
  });
});
