import * as z from 'zod';
import { describe, expect, it } from 'vitest';
import { mcpEndpoint } from '../mcp-endpoint';
import { servedScopes, TOOLS } from '../tools/registry';
import { READ_ONLY, structured, type ToolDefinition } from '../tools/tool-kit';
import { connected, oauthParts } from './harness';
import { legacyInitialize, legacyRequest, modernRequest, rpcMessage } from './mcp-client';
import { CLAUDE, CLAUDE_CODE, CONFIG, LIVE_CONFIG } from './support';
import { testToolDeps } from './tool-deps';

/** A stand-in for the first propose tool, which this lane does not build. */
const PROPOSE_SOMETHING: ToolDefinition = {
  name: 'propose_something',
  scope: 'propose',
  register: (server, _context, options) => {
    server.registerTool(
      'propose_something',
      {
        description: 'A test tool.',
        inputSchema: z.strictObject({}),
        annotations: READ_ONLY,
        ...options,
      },
      () => structured({ proposed: true }),
    );
  },
};

const WITH_PROPOSE = [...TOOLS, PROPOSE_SOMETHING];

function endpoint(parts: ReturnType<typeof oauthParts>) {
  return mcpEndpoint({
    config: CONFIG,
    store: parts.store,
    budget: () => ({ ok: true }),
    log: parts.log,
    toolDeps: testToolDeps(),
    tools: WITH_PROPOSE,
  });
}

const STEP_UP =
  'Bearer error="insufficient_scope", error_description="Insufficient scope", scope="read propose", resource_metadata="https://voxsol.app/.well-known/oauth-protected-resource/mcp"';

describe('a valid token without the scope a tool needs', () => {
  it('gets 403 insufficient_scope naming every scope it needs, in both protocol generations', async () => {
    const parts = oauthParts();
    const mcp = endpoint(parts);
    const { tokens } = await connected(parts, CLAUDE, ['read']);
    const args = { name: 'propose_something', arguments: {} };
    const modern = await mcp(modernRequest(tokens.access_token, 'tools/call', args));
    expect([modern.status, modern.headers.get('www-authenticate')]).toEqual([403, STEP_UP]);
    await mcp(legacyInitialize(tokens.access_token));
    const legacy = await mcp(legacyRequest(tokens.access_token, 'tools/call', args));
    expect([legacy.status, legacy.headers.get('www-authenticate')]).toEqual([403, STEP_UP]);
  });

  it('is shown the tool, so hosted Claude can step up; with the scope, the tool runs', async () => {
    const parts = oauthParts();
    const mcp = endpoint(parts);
    const { tokens } = await connected(parts, CLAUDE, ['read', 'propose']);
    const listed = await rpcMessage(await mcp(modernRequest(tokens.access_token, 'tools/list')));
    expect(JSON.stringify(listed)).toContain('propose_something');
    const ran = await mcp(
      modernRequest(tokens.access_token, 'tools/call', {
        name: 'propose_something',
        arguments: {},
      }),
    );
    expect(await rpcMessage(ran)).toMatchObject({
      result: { structuredContent: { proposed: true } },
    });
  });

  it('never meets a tool beyond its client: Claude Code (read only) neither sees one nor gets a 403 loop', async () => {
    const parts = oauthParts();
    const mcp = endpoint(parts);
    const { tokens } = await connected(parts, CLAUDE_CODE, ['read']);
    const listed = await rpcMessage(await mcp(modernRequest(tokens.access_token, 'tools/list')));
    expect(JSON.stringify(listed)).not.toContain('propose_something');
    const called = await mcp(
      modernRequest(tokens.access_token, 'tools/call', {
        name: 'propose_something',
        arguments: {},
      }),
    );
    expect(called.status).toBe(200);
    expect(await rpcMessage(called)).toHaveProperty('error');
  });
});

describe('the scopes served today', () => {
  it('are read and propose, while a read-only config still asks for read alone', async () => {
    expect(servedScopes()).toEqual(['read', 'propose']);
    expect(servedScopes(WITH_PROPOSE)).toEqual(['read', 'propose']);
    const parts = oauthParts();
    const live = mcpEndpoint({
      config: LIVE_CONFIG,
      store: parts.store,
      budget: () => ({ ok: true }),
      log: parts.log,
      toolDeps: testToolDeps(),
    });
    const challenge = (await live(modernRequest(null, 'tools/list'))).headers.get(
      'www-authenticate',
    );
    expect(challenge).toContain('scope="read"');
  });
});
