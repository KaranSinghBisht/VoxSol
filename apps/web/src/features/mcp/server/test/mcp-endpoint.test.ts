import { describe, expect, it, vi } from 'vitest';
import { authenticateRequest } from '@/features/auth/server/request-auth';
import { ENV, testPrivy } from '@/server/test/support/route-requests';
import { mcpEndpoint } from '../mcp-endpoint';
import { revocationEndpoint } from '../revocation';
import { connected, oauthParts } from './harness';
import { memoryStore } from './memory-store';
import { legacyInitialize, legacyRequest, modernRequest, rpcMessage } from './mcp-client';
import { CLAUDE, CLAUDE_CODE, CONFIG, formPost, testClock } from './support';
import { testToolDeps } from './tool-deps';

const CHALLENGE =
  'Bearer error="invalid_token", resource_metadata="https://voxsol.app/.well-known/oauth-protected-resource/mcp", scope="read propose"';

const LIMITS = {
  perTransactionCap: { currency: 'INR', amount: '10000' },
  solReserve: { symbol: 'SOL', amount: '0.005' },
  networkFeeCap: { symbol: 'SOL', amount: '0.001' },
};

async function refused(response: Response): Promise<[number, string | null, unknown]> {
  return [response.status, response.headers.get('www-authenticate'), await response.json()];
}

describe('/mcp with a valid token: get_limits through the protocol', () => {
  it('serves a 2026-07-28 client (Claude Code) in one JSON answer per request', async () => {
    const parts = oauthParts();
    const { tokens } = await connected(parts, CLAUDE_CODE);
    const call = modernRequest(tokens.access_token, 'tools/call', {
      name: 'get_limits',
      arguments: {},
    });
    const response = await parts.mcp(call);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/json');
    const message = await rpcMessage(response);
    expect(message).toMatchObject({ result: { structuredContent: LIMITS } });
  });

  it('serves a 2025-era client (hosted Claude) statelessly: initialize, then calls with no session', async () => {
    const parts = oauthParts();
    const { tokens } = await connected(parts);
    const init = await parts.mcp(legacyInitialize(tokens.access_token));
    expect(init.headers.get('mcp-session-id')).toBeNull();
    expect(await rpcMessage(init)).toMatchObject({ result: { protocolVersion: '2025-11-25' } });
    const list = await rpcMessage(
      await parts.mcp(legacyRequest(tokens.access_token, 'tools/list')),
    );
    const tools = (list as { result: { tools: { name: string; annotations: object }[] } }).result
      .tools;
    expect(tools.find((tool) => tool.name === 'get_limits')).toMatchObject({
      annotations: { readOnlyHint: true },
    });
    const call = legacyRequest(tokens.access_token, 'tools/call', {
      name: 'get_limits',
      arguments: {},
    });
    const result = await rpcMessage(await parts.mcp(call));
    expect(result).toMatchObject({ result: { structuredContent: LIMITS } });
    expect(
      JSON.parse((result as { result: { content: [{ text: string }] } }).result.content[0].text),
    ).toEqual(LIMITS);
  });

  it('opens no stream for subscriptions/listen: nothing here notifies, and a function never waits', async () => {
    const parts = oauthParts();
    const { tokens } = await connected(parts, CLAUDE_CODE);
    const listen = modernRequest(tokens.access_token, 'subscriptions/listen', {
      notifications: { toolsListChanged: true },
    });
    const response = await parts.mcp(listen);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(await rpcMessage(response)).toMatchObject({ error: { code: -32603 } });
  });

  it('refuses a body over 64 KiB with 413 before parsing it, in both protocol generations', async () => {
    const parts = oauthParts();
    const { tokens } = await connected(parts);
    const padding = 'x'.repeat(65 * 1024);
    const modern = modernRequest(tokens.access_token, 'tools/list', { padding });
    expect((await parts.mcp(modern)).status).toBe(413);
    const legacy = legacyRequest(tokens.access_token, 'tools/list', { padding });
    expect((await parts.mcp(legacy)).status).toBe(413);
  });

  it('charges the budget per user after the token, and answers 429 when it is spent', async () => {
    const parts = oauthParts();
    const { tokens, grant } = await connected(parts);
    parts.budget.mockReturnValueOnce({ ok: false, retryAfterSeconds: 7 } as never);
    const response = await parts.mcp(modernRequest(tokens.access_token, 'tools/list'));
    expect([response.status, response.headers.get('retry-after')]).toEqual([429, '7']);
    expect(parts.budget).toHaveBeenCalledWith(grant.userId);
  });
});

describe('/mcp serves one call at a time', () => {
  it.each(['[', ' \n\t[', '\uFEFF['])('refuses a batch that starts with %j', async (opening) => {
    const parts = oauthParts();
    const { tokens } = await connected(parts);
    const one = await legacyRequest(tokens.access_token, 'tools/call', {
      name: 'get_limits',
      arguments: {},
    }).text();
    const { headers } = legacyRequest(tokens.access_token, 'tools/list');
    const body = `${opening}${one},${one}]`;
    const batch = new Request(CONFIG.resource, { method: 'POST', headers, body });
    const response = await parts.mcp(batch);
    expect([response.status, await response.json()]).toEqual([
      400,
      { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Batches are not served' } },
    ]);
  });

  it('serves a call whose body starts with a space', async () => {
    const parts = oauthParts();
    const { tokens } = await connected(parts);
    const call = legacyRequest(tokens.access_token, 'tools/call', {
      name: 'get_limits',
      arguments: {},
    });
    const { headers } = call;
    const body = ` ${await call.text()}`;
    const spaced = new Request(CONFIG.resource, { method: 'POST', headers, body });
    expect(await rpcMessage(await parts.mcp(spaced))).toMatchObject({
      result: { structuredContent: LIMITS },
    });
  });
});

describe('/mcp refuses, with the challenge Claude reconnects on', () => {
  it('a missing token: the bare challenge, and the budget is never touched', async () => {
    const parts = oauthParts();
    const response = await parts.mcp(modernRequest(null, 'tools/list'));
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toBe(
      CHALLENGE.replace('error="invalid_token", ', ''),
    );
    expect(parts.budget).not.toHaveBeenCalled();
  });

  it.each([
    ['garbage', 'not-a-token'],
    ['an unknown token of the right shape', `vxs_at_${'A'.repeat(43)}`],
    ['a basic credential', null],
  ])('%s', async (_name, token) => {
    const parts = oauthParts();
    const request =
      token === null
        ? new Request(CONFIG.resource, { method: 'POST', headers: { authorization: 'Basic eDp5' } })
        : modernRequest(token, 'tools/list');
    expect(await refused(await parts.mcp(request))).toEqual([
      401,
      CHALLENGE,
      { error: 'invalid_token' },
    ]);
  });

  it('an expired token', async () => {
    const parts = oauthParts();
    const { tokens } = await connected(parts);
    parts.clock.advance(CONFIG.lifetimes.accessTokenSeconds);
    expect(
      await refused(await parts.mcp(modernRequest(tokens.access_token, 'tools/list'))),
    ).toEqual([401, CHALLENGE, { error: 'invalid_token' }]);
  });

  it('a token revoked by its client (RFC 7009), at once, refresh token included', async () => {
    const parts = oauthParts();
    const { tokens } = await connected(parts);
    const revoke = formPost(CONFIG.endpoints.revoke, {
      token: tokens.refresh_token,
      client_id: CLAUDE.clientId,
    });
    expect((await revocationEndpoint(revoke, parts)).status).toBe(200);
    expect((await parts.mcp(modernRequest(tokens.access_token, 'tools/list'))).status).toBe(401);
  });

  it('but not when another client asks to revoke it, and an unknown token is answered the same', async () => {
    const parts = oauthParts();
    const { tokens } = await connected(parts);
    const other = formPost(CONFIG.endpoints.revoke, {
      token: tokens.access_token,
      client_id: CLAUDE_CODE.clientId,
    });
    expect((await revocationEndpoint(other, parts)).status).toBe(200);
    const unknown = formPost(CONFIG.endpoints.revoke, {
      token: 'nonsense',
      client_id: CLAUDE.clientId,
    });
    expect((await revocationEndpoint(unknown, parts)).status).toBe(200);
    expect((await parts.mcp(modernRequest(tokens.access_token, 'tools/list'))).status).toBe(200);
  });

  it('a token without read: no tools are served at all', async () => {
    const parts = oauthParts();
    // The consent route never grants this (read is required); the endpoint holds the line anyway.
    const { tokens } = await connected(parts, CLAUDE, ['propose']);
    const listed = await rpcMessage(
      await parts.mcp(modernRequest(tokens.access_token, 'tools/list')),
    );
    expect(listed).toMatchObject({ error: { code: -32601 } });
    const call = modernRequest(tokens.access_token, 'tools/call', {
      name: 'get_limits',
      arguments: {},
    });
    const called = await rpcMessage(await parts.mcp(call));
    expect(called).toHaveProperty('error');
    expect(called).not.toHaveProperty('result');
  });

  it('a token issued for another resource (an audience other than /mcp)', async () => {
    const parts = oauthParts();
    const { tokens } = await connected(parts);
    // The same store behind an endpoint whose resource is somewhere else.
    const elsewhere = mcpEndpoint({
      config: { ...CONFIG, resource: 'https://voxsol.app/other-mcp' },
      store: parts.store,
      budget: () => ({ ok: true }),
      log: vi.fn(),
      toolDeps: testToolDeps(),
    });
    expect((await elsewhere(modernRequest(tokens.access_token, 'tools/list'))).status).toBe(401);
  });

  it("a Privy access token: the app's own sign-in is not a key to /mcp", async () => {
    const privy = await testPrivy();
    const privyToken = await privy.tokenFor('did:privy:mcpaudience');
    const parts = oauthParts();
    const lookups = vi.spyOn(parts.store, 'findAccessToken');
    expect(await refused(await parts.mcp(modernRequest(privyToken, 'tools/list')))).toEqual([
      401,
      CHALLENGE,
      { error: 'invalid_token' },
    ]);
    // Refused by its shape alone: nothing that isn't one of our access tokens is looked up.
    expect(lookups).not.toHaveBeenCalled();
  });

  it("and the other way: an MCP access token is refused by the app's own API", async () => {
    const privy = await testPrivy();
    const { tokens } = await connected({ store: memoryStore(testClock().now).store });
    const request = new Request('http://localhost:3000/api/me', {
      headers: { authorization: `Bearer ${tokens.access_token}` },
    });
    const auth = await authenticateRequest(request, {
      env: ENV,
      verifierFor: privy.verifierFor,
      log: vi.fn(),
    });
    expect(auth.ok).toBe(false);
    expect(!auth.ok && auth.response.status).toBe(401);
  });

  it('a request from a web page on another origin, before the token is even read', async () => {
    const parts = oauthParts();
    const { tokens } = await connected(parts);
    const request = modernRequest(
      tokens.access_token,
      'tools/list',
      {},
      { origin: 'https://evil.example' },
    );
    const response = await parts.mcp(request);
    expect(response.status).toBe(403);
    expect(parts.budget).not.toHaveBeenCalled();
    const fromClaude = modernRequest(
      tokens.access_token,
      'tools/list',
      {},
      { origin: 'https://claude.ai' },
    );
    expect((await parts.mcp(fromClaude)).status).toBe(200);
  });
});
