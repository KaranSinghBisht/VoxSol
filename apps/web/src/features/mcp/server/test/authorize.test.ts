import { DbError } from '@voxsol/db';
import { describe, expect, it, vi } from 'vitest';
import { authorize } from '../authorize';
import { BETA_CLIENTS } from '../clients';
import { secretHash } from '../secrets';
import { authorizeRequest, oauthParts, type OAuthParts } from './harness';
import { CLAUDE, CLAUDE_CODE, CONFIG, handleOf, LIVE_CONFIG, locationOf, pkce } from './support';

const { challenge } = pkce();

/** The pending request a consent link points at, read as its first viewer would claim it. */
async function pendingOf(parts: OAuthParts, response: Response) {
  return parts.store.claimPendingRequest(secretHash(handleOf(response)), 'viewer');
}

describe('GET /oauth/authorize: a request that checks out', () => {
  it('stores it and sends the browser to the consent page with the handle in the fragment only', async () => {
    const parts = oauthParts();
    const response = await authorize(authorizeRequest(CLAUDE, challenge), parts.authorizeDeps);
    expect(response.status).toBe(303);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const location = locationOf(response);
    expect(location.origin + location.pathname + location.search).toBe(
      'https://voxsol.app/connect',
    );
    expect(location.hash).toMatch(/^#request=vxs_rq_[A-Za-z0-9_-]{43}$/);
    expect(await pendingOf(parts, response)).toEqual({
      clientId: CLAUDE.clientId,
      clientName: 'Claude',
      redirectUri: CLAUDE.redirectUri,
      state: 'claude-state-1',
      codeChallenge: challenge,
      resource: CONFIG.resource,
      offered: ['read', 'propose'],
      downgraded: false,
    });
    // Only the handle's hash is kept.
    expect(parts.dump()).not.toContain(handleOf(response));
  });

  it('offers Claude Code read only, on whatever loopback port it picked, and says it was cut', async () => {
    const parts = oauthParts();
    const response = await authorize(authorizeRequest(CLAUDE_CODE, challenge), parts.authorizeDeps);
    expect(await pendingOf(parts, response)).toMatchObject({
      clientName: 'Claude Code',
      redirectUri: 'http://localhost:3118/callback',
      offered: ['read'],
      downgraded: true,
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
      'any other file on claude.ai',
      { client_id: 'https://claude.ai/some/user/controlled/file.json' },
      'unknown_client',
    ],
    [
      "Claude's client ID with a port",
      { client_id: 'https://claude.ai:443/oauth/mcp-oauth-client-metadata' },
      'unknown_client',
    ],
    [
      "Claude's client ID with a trailing slash",
      { client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata/' },
      'unknown_client',
    ],
    [
      'a redirect the client does not list',
      { redirect_uri: 'https://evil.example/steal' },
      'invalid_redirect',
    ],
    [
      "Claude's redirect on another port",
      { redirect_uri: 'https://claude.ai:8443/api/mcp/auth_callback' },
      'invalid_redirect',
    ],
    [
      "Claude's redirect with a query",
      { redirect_uri: 'https://claude.ai/api/mcp/auth_callback?to=https://evil.example' },
      'invalid_redirect',
    ],
    [
      'another path on claude.ai',
      { redirect_uri: 'https://claude.ai/x?to=https://evil.example' },
      'invalid_redirect',
    ],
    [
      'a look-alike of the listed redirect',
      { redirect_uri: 'https://claude.ai/api/mcp/auth_callback/' },
      'invalid_redirect',
    ],
    [
      'a loopback redirect for hosted Claude',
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

  it.each([
    'http://localhost:3118/other',
    'http://localhost:3118/callback?x=1',
    'http://localhost.evil.example:3118/callback',
    'https://localhost:3118/callback',
    'http://[::1]:3118/callback',
  ])('Claude Code redirecting to %s: our own error page', async (redirectUri) => {
    const parts = oauthParts();
    const request = authorizeRequest(CLAUDE_CODE, challenge, { redirect_uri: redirectUri });
    const response = await authorize(request, parts.authorizeDeps);
    expect(response.headers.get('location')).toBe(
      'https://voxsol.app/connect?error=invalid_redirect',
    );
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

  it('a client that is no longer registered', async () => {
    const parts = oauthParts(BETA_CLIENTS.filter((client) => client.clientId !== CLAUDE.clientId));
    const response = await authorize(authorizeRequest(CLAUDE, challenge), parts.authorizeDeps);
    expect(response.headers.get('location')).toBe(
      'https://voxsol.app/connect?error=unknown_client',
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

  it('a state with characters outside visible ASCII', async () => {
    const parts = oauthParts();
    for (const state of ['caf\u00e9', 'line\nbreak', 'nul\u0000']) {
      const request = authorizeRequest(CLAUDE, challenge, { state });
      const location = locationOf(await authorize(request, parts.authorizeDeps));
      expect(location.searchParams.get('error')).toBe('invalid_request');
    }
  });
});

describe('the scopes on offer today', () => {
  it('are read only, whatever hosted Claude asks for, and the screen says it asked for more', async () => {
    const parts = oauthParts();
    const deps = { ...parts.authorizeDeps, config: LIVE_CONFIG };
    const response = await authorize(authorizeRequest(CLAUDE, challenge), deps);
    expect(await pendingOf(parts, response)).toMatchObject({
      offered: ['read'],
      downgraded: true,
    });
  });
});

describe('a request the store cannot take', () => {
  it('goes back to the client as temporarily_unavailable, logged by its code only', async () => {
    const parts = oauthParts();
    const log = vi.fn();
    const store = {
      ...parts.store,
      savePendingRequest: () => Promise.reject(new DbError('conflict', 'VX012')),
    };
    const response = await authorize(authorizeRequest(CLAUDE, challenge), {
      config: CONFIG,
      store,
      log,
    });
    const location = locationOf(response);
    expect(location.origin + location.pathname).toBe(CLAUDE.redirectUri);
    expect(location.searchParams.get('error')).toBe('temporarily_unavailable');
    expect(log).toHaveBeenCalledWith('mcp.request_not_saved', { code: 'conflict' });
  });
});
