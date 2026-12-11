import { describe, expect, it, vi } from 'vitest';
import type { EnvSource } from '@/features/auth/public-env';
import {
  authorizationServerRoute,
  authorizeRoute,
  mcpRoute,
  otherMethod,
  protectedResourceRoute,
  revokeRoute,
  tokenRoute,
} from '../live-routes';
import { connectOffer, consentDecisionLive, consentOpenLive } from '../live-user-routes';
import { mcpSite } from '../switch';
import { authorizeRequest } from './harness';
import { modernRequest } from './mcp-client';
import { CLAUDE, formPost, pkce } from './support';

const LOCAL = 'http://127.0.0.1:3000';
const ON: EnvSource = { MCP_ENABLED: '1' };

function at(path: string, init?: RequestInit): Request {
  return new Request(`${LOCAL}${path}`, init);
}

/** Every route of the connection, called the way its app/ file calls it. */
const ROUTES = [
  ['GET /.well-known/oauth-protected-resource/mcp', protectedResourceRoute, () => at('/x')],
  ['GET /.well-known/oauth-authorization-server', authorizationServerRoute, () => at('/x')],
  ['GET /oauth/authorize', authorizeRoute, () => at('/oauth/authorize?client_id=x')],
  ['POST /oauth/token', tokenRoute, () => formPost(`${LOCAL}/oauth/token`, {})],
  ['POST /oauth/revoke', revokeRoute, () => formPost(`${LOCAL}/oauth/revoke`, {})],
  ['POST /mcp', mcpRoute, () => at('/mcp', { method: 'POST' })],
  ['GET /mcp', otherMethod('POST'), () => at('/mcp')],
  ['POST /api/mcp/consent/open', consentOpenLive, () => at('/api/mcp/consent/open')],
  ['POST /api/mcp/consent', consentDecisionLive, () => at('/api/mcp/consent')],
] as const;

async function answer(response: Response) {
  return [response.status, await response.text(), response.headers.get('cache-control')];
}

describe('with the switch off', () => {
  it.each(ROUTES)('%s answers exactly like an unknown /api path', async (_name, route, request) => {
    for (const env of [{}, { MCP_ENABLED: 'true' }, { MCP_ENABLED: '0' }, { MCP_ENABLED: ' 1' }]) {
      expect(await answer(await route(request(), env))).toEqual([
        404,
        '{"error":"not_found"}',
        'no-store',
      ]);
    }
  });
});

describe('the switch on, and the site', () => {
  it('serves only where the site has exactly one origin: never in a preview', () => {
    const log = vi.fn();
    const preview = {
      ...ON,
      VERCEL_ENV: 'preview',
      VERCEL_BRANCH_URL: 'voxsol-git-v2.vercel.app',
      VERCEL_URL: 'voxsol-abc123.vercel.app',
    };
    expect(mcpSite(preview, LOCAL, log)).toEqual({ on: false, why: 'no_single_origin' });
    const production = {
      ...ON,
      VERCEL_ENV: 'production',
      VERCEL_PROJECT_PRODUCTION_URL: 'voxsol.app',
    };
    const site = mcpSite(production, 'https://voxsol.app/mcp', log);
    expect(site.on && site.config.issuer).toBe('https://voxsol.app');
    expect(site.on && site.config.scopes).toEqual(['read', 'propose']);
    const disagreeing = { ...production, SITE_ORIGIN: 'https://evil.example' };
    expect(mcpSite(disagreeing, 'https://voxsol.app/mcp', log).on).toBe(false);
  });

  it('serves both documents for the one origin, asking for read only', async () => {
    const resource = (await (await protectedResourceRoute(at('/x'), ON)).json()) as object;
    expect(resource).toMatchObject({
      resource: `${LOCAL}/mcp`,
      authorization_servers: [LOCAL],
      scopes_supported: ['read', 'propose'],
    });
    const server = (await (await authorizationServerRoute(at('/x'), ON)).json()) as object;
    expect(server).toMatchObject({ issuer: LOCAL, token_endpoint: `${LOCAL}/oauth/token` });
  });

  it('challenges /mcp without a token even with no database, and answers 405 to other methods', async () => {
    const local = modernRequest(null, 'tools/list');
    const request = new Request(`${LOCAL}/mcp`, {
      method: 'POST',
      headers: local.headers,
      body: await local.text(),
    });
    const response = await mcpRoute(request, ON);
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toBe(
      `Bearer resource_metadata="${LOCAL}/.well-known/oauth-protected-resource/mcp", scope="read propose"`,
    );
    const other = await otherMethod('POST')(at('/mcp'), ON);
    expect([other.status, other.headers.get('allow')]).toEqual([405, 'POST']);
  });

  it('sends an unknown client to our own page only, and a known one to the consent page, writing nothing', async () => {
    const unknown = await authorizeRoute(
      at('/oauth/authorize?client_id=https://evil.example/c&redirect_uri=https://evil.example/cb'),
      ON,
    );
    expect([unknown.status, unknown.headers.get('location')]).toEqual([
      303,
      `${LOCAL}/connect?error=unknown_client`,
    ]);
    const query = new URL(
      authorizeRequest(CLAUDE, pkce().challenge, { resource: `${LOCAL}/mcp` }).url,
    ).search;
    const known = at(`/oauth/authorize${query}`);
    // No database is configured here: the request still reaches the consent page, since nothing is stored.
    const page = new URL((await authorizeRoute(known, ON)).headers.get('location') ?? '');
    expect([page.origin + page.pathname, page.search]).toEqual([`${LOCAL}/connect`, '']);
    expect(new URLSearchParams(page.hash.slice(1)).get('client_id')).toBe(CLAUDE.clientId);
  });

  it('answers a token request 503 with a fixed code when there is no database', async () => {
    const form = formPost(`${LOCAL}/oauth/token`, {
      grant_type: 'refresh_token',
      refresh_token: `vxs_rt_${'A'.repeat(43)}`,
      client_id: CLAUDE.clientId,
    });
    const response = await tokenRoute(form, ON);
    expect(await answer(response)).toEqual([
      503,
      '{"error":"temporarily_unavailable"}',
      'no-store',
    ]);
  });
});

describe('the "Connect to Claude" entry', () => {
  it('offers the connector address only while the switch is on', () => {
    expect(connectOffer({}, `${LOCAL}/api/mcp/apps`)).toBeNull();
    expect(connectOffer({ MCP_ENABLED: 'yes' }, `${LOCAL}/api/mcp/apps`)).toBeNull();
    expect(connectOffer(ON, `${LOCAL}/api/mcp/apps`)).toEqual({ connectorUrl: `${LOCAL}/mcp` });
  });
});
