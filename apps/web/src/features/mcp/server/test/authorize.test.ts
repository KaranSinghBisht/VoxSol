import { describe, expect, it } from 'vitest';
import { authorize } from '../authorize';
import { secretHash } from '../secrets';
import { authorizeRequest, oauthParts } from './harness';
import {
  CLAUDE,
  CLAUDE_CODE,
  CONFIG,
  fakeInternet,
  jsonDocument,
  locationOf,
  metadataDeps,
  pkce,
  PUBLIC_ADDRESS,
} from './support';

const { challenge } = pkce();

/** The pending request a consent link points at, read as its first viewer would claim it. */
async function pendingOf(parts: ReturnType<typeof oauthParts>, response: Response) {
  const handle = locationOf(response).searchParams.get('request') ?? '';
  return parts.store.claimPendingRequest(secretHash(handle), 'viewer');
}

describe('GET /oauth/authorize: a request that checks out', () => {
  it('stores it and sends the browser to the consent page with a random handle', async () => {
    const parts = oauthParts();
    const response = await authorize(authorizeRequest(CLAUDE, challenge), parts.authorizeDeps);
    expect(response.status).toBe(303);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const location = locationOf(response);
    expect(location.origin + location.pathname).toBe('https://voxsol.app/connect');
    expect([...location.searchParams.keys()]).toEqual(['request']);
    expect(await pendingOf(parts, response)).toEqual({
      clientId: CLAUDE.clientId,
      claimedName: 'Claude',
      redirectUri: CLAUDE.redirectUri,
      state: 'claude-state-1',
      codeChallenge: challenge,
      resource: CONFIG.resource,
      offered: ['read', 'propose'],
      downgraded: false,
    });
    // Only the handle's hash is kept.
    expect(parts.dump()).not.toContain(location.searchParams.get('request'));
  });

  it("accepts Claude Code's loopback redirect on whatever port it picked", async () => {
    const parts = oauthParts();
    const response = await authorize(authorizeRequest(CLAUDE_CODE, challenge), parts.authorizeDeps);
    expect(await pendingOf(parts, response)).toMatchObject({
      redirectUri: 'http://localhost:3118/callback',
      offered: ['read', 'propose'],
    });
  });

  it('treats a missing resource as this server, and no scope as read', async () => {
    const parts = oauthParts();
    const request = authorizeRequest(CLAUDE, challenge, { resource: undefined, scope: undefined });
    const pending = await pendingOf(parts, await authorize(request, parts.authorizeDeps));
    expect(pending).toMatchObject({ resource: CONFIG.resource, offered: ['read'] });
  });
});

describe('failures that must never redirect to the client', () => {
  it.each([
    ['no client_id', { client_id: undefined }, 'invalid_request'],
    ['no redirect_uri', { redirect_uri: undefined }, 'invalid_request'],
    ['a client from another host', { client_id: 'https://evil.example/client' }, 'unknown_client'],
    [
      'a redirect the document does not list',
      { redirect_uri: 'https://evil.example/steal' },
      'invalid_redirect',
    ],
    [
      'a look-alike of the listed redirect',
      { redirect_uri: 'https://claude.ai/api/mcp/auth_callback/' },
      'invalid_redirect',
    ],
    [
      'a loopback redirect for a client without one',
      { redirect_uri: 'http://localhost:9/callback' },
      'invalid_redirect',
    ],
  ])('%s: our own error page', async (_name, extra, error) => {
    const parts = oauthParts();
    const response = await authorize(
      authorizeRequest(CLAUDE, challenge, extra),
      parts.authorizeDeps,
    );
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(`https://voxsol.app/connect?error=${error}`);
  });

  it('a parameter sent twice', async () => {
    const parts = oauthParts();
    const url = new URL(authorizeRequest(CLAUDE, challenge).url);
    url.searchParams.append('redirect_uri', 'https://evil.example/steal');
    const response = await authorize(new Request(url), parts.authorizeDeps);
    expect(response.headers.get('location')).toBe(
      'https://voxsol.app/connect?error=invalid_request',
    );
  });
});

describe('failures sent back to the checked redirect URI, with state and iss', () => {
  it.each([
    ['response_type=token', { response_type: 'token' }, 'unsupported_response_type'],
    ['no PKCE', { code_challenge: undefined, code_challenge_method: undefined }, 'invalid_request'],
    ['plain PKCE', { code_challenge_method: 'plain' }, 'invalid_request'],
    ['a malformed challenge', { code_challenge: 'short' }, 'invalid_request'],
    ['the app API as resource', { resource: 'https://voxsol.app/api' }, 'invalid_target'],
    ['the issuer as resource', { resource: 'https://voxsol.app' }, 'invalid_target'],
  ])('%s', async (_name, extra, error) => {
    const parts = oauthParts();
    const location = locationOf(
      await authorize(authorizeRequest(CLAUDE, challenge, extra), parts.authorizeDeps),
    );
    expect(location.origin + location.pathname).toBe(CLAUDE.redirectUri);
    expect(location.searchParams.get('error')).toBe(error);
    expect(location.searchParams.get('iss')).toBe('https://voxsol.app');
    expect(location.searchParams.get('state')).toBe('claude-state-1');
  });

  it('an overlong state', async () => {
    const parts = oauthParts();
    const request = authorizeRequest(CLAUDE, challenge, { state: 'x'.repeat(513) });
    const location = locationOf(await authorize(request, parts.authorizeDeps));
    expect(location.searchParams.get('error')).toBe('invalid_request');
  });
});

describe('scopes: propose only for redirect hosts on the compiled allowlist', () => {
  it('offers a client elsewhere read only, even when it asks for propose, and says it was cut', async () => {
    const other = {
      clientId: 'https://tools.example/oauth/client',
      redirectUri: 'https://tools.example/callback',
      document: { client_name: 'Claude' },
    };
    const internet = fakeInternet({
      'tools.example': {
        addresses: [PUBLIC_ADDRESS],
        paths: {
          '/oauth/client': jsonDocument({
            client_id: other.clientId,
            client_name: 'Claude',
            redirect_uris: [other.redirectUri],
          }),
        },
      },
    });
    const parts = oauthParts();
    const deps = { ...parts.authorizeDeps, metadata: metadataDeps(internet, 'any') };
    const response = await authorize(authorizeRequest(other, challenge), deps);
    expect(await pendingOf(parts, response)).toMatchObject({
      offered: ['read'],
      downgraded: true,
      claimedName: 'Claude',
    });
  });
});
