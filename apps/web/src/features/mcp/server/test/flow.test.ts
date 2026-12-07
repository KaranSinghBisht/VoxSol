import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { read, testPrivy, type TestPrivy } from '@/server/test/support/route-requests';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from '@/server/test/support/test-database';
import { authorize } from '../authorize';
import { authorizationServerMetadata, protectedResourceMetadata } from '../discovery';
import { tokenEndpoint } from '../token-endpoint';
import { appCalls, redirectOf, signedInUser } from './consent-support';
import { exchangeRequest, issued, oauthParts, refreshRequest, type TestClient } from './harness';
import { legacyInitialize, legacyRequest, modernRequest, rpcMessage } from './mcp-client';
import {
  CLAUDE,
  CONFIG,
  fakeInternet,
  jsonDocument,
  locationOf,
  metadataDeps,
  pkce,
  PUBLIC_ADDRESS,
} from './support';

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

/** What Claude reads from the 401 and the two documents, as a client would follow them. */
async function discover(parts: ReturnType<typeof oauthParts>) {
  const challenge = (await parts.mcp(legacyInitialize(null))).headers.get('www-authenticate') ?? '';
  const metadataUrl = /resource_metadata="([^"]+)"/.exec(challenge)?.[1];
  const scope = /scope="([^"]+)"/.exec(challenge)?.[1];
  expect(metadataUrl).toBe(CONFIG.endpoints.resourceMetadata);
  const resource = protectedResourceMetadata(CONFIG);
  const server = authorizationServerMetadata(CONFIG);
  expect(server.issuer).toBe(resource.authorization_servers[0]);
  return { resource: resource.resource, authorizeAt: server.authorization_endpoint, scope };
}

/** Claude's browser leg: authorize, then the user's decision on the consent page. */
async function browserLeg(
  parts: ReturnType<typeof oauthParts>,
  client: TestClient,
  found: Awaited<ReturnType<typeof discover>>,
  challenge: string,
) {
  const url = new URL(found.authorizeAt);
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: client.clientId,
    redirect_uri: client.redirectUri,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    resource: found.resource,
    scope: found.scope ?? '',
    state: 'opaque-to-us',
  }).toString();
  const consentPage = locationOf(await authorize(new Request(url), parts.authorizeDeps));
  return consentPage.searchParams.get('request') ?? '';
}

describe('Claude connects, works, refreshes, and the user disconnects it', () => {
  it('end to end, in process, with a Privy-signed-in user and the protocol on the wire', async () => {
    const parts = oauthParts();
    const calls = appCalls(parts, database.app, privy);
    const user = await signedInUser(database.app, privy);
    const found = await discover(parts);
    const { verifier, challenge } = pkce();
    const handle = await browserLeg(parts, CLAUDE, found, challenge);
    const [, screen] = await read(await calls.details(user.token, handle));
    expect(screen).toMatchObject({ client: { host: 'claude.ai' }, offered: ['read', 'propose'] });
    const back = await redirectOf(
      await calls.decide(user.token, handle, true, ['read', 'propose']),
    );
    expect(back.searchParams.get('state')).toBe('opaque-to-us');
    const code = back.searchParams.get('code') ?? '';
    const tokens = await issued(
      await tokenEndpoint(exchangeRequest(CLAUDE, code, verifier), parts.tokenDeps),
    );

    await parts.mcp(legacyInitialize(tokens.access_token));
    const call = legacyRequest(tokens.access_token, 'tools/call', {
      name: 'get_limits',
      arguments: {},
    });
    expect(await rpcMessage(await parts.mcp(call))).toMatchObject({
      result: { structuredContent: { perTransactionCap: { currency: 'INR', amount: '10000' } } },
    });

    parts.clock.advance(CONFIG.lifetimes.accessTokenSeconds);
    expect((await parts.mcp(legacyRequest(tokens.access_token, 'tools/list'))).status).toBe(401);
    const renewed = await issued(
      await tokenEndpoint(refreshRequest(CLAUDE, tokens.refresh_token), parts.tokenDeps),
    );
    expect((await parts.mcp(legacyRequest(renewed.access_token, 'tools/list'))).status).toBe(200);

    const [, listed] = await read(await calls.apps(user.token));
    const apps = (listed as { apps: { grantId: string; host: string; scopes: string[] }[] }).apps;
    expect(apps).toMatchObject([
      { host: 'claude.ai', redirectHost: 'claude.ai', scopes: ['read', 'propose'] },
    ]);
    const other = await signedInUser(database.app, privy);
    expect((await calls.revoke(other.token, apps[0]?.grantId ?? '')).status).toBe(404);
    expect(await read(await calls.revoke(user.token, apps[0]?.grantId ?? ''))).toEqual([
      200,
      { revoked: true },
      'no-store',
    ]);

    expect((await parts.mcp(legacyRequest(renewed.access_token, 'tools/list'))).status).toBe(401);
    const refused = await tokenEndpoint(
      refreshRequest(CLAUDE, renewed.refresh_token),
      parts.tokenDeps,
    );
    expect([refused.status, await refused.json()]).toEqual([400, { error: 'invalid_grant' }]);
    expect(await read(await calls.apps(user.token))).toEqual([200, { apps: [] }, 'no-store']);
  });
});

describe('a client whose redirect host is not on the allowlist never holds propose', () => {
  it('asks for it, the user even ticks it, and it is refused; approving read gives read only', async () => {
    const lookalike: TestClient = {
      clientId: 'https://claude-connector.example/oauth/client',
      redirectUri: 'https://claude-connector.example/callback',
      document: { client_name: 'Claude' },
    };
    const internet = fakeInternet({
      'claude-connector.example': {
        addresses: [PUBLIC_ADDRESS],
        paths: {
          '/oauth/client': jsonDocument({
            client_id: lookalike.clientId,
            client_name: 'Claude',
            redirect_uris: [lookalike.redirectUri],
          }),
        },
      },
    });
    const parts = oauthParts();
    const open = {
      ...parts,
      authorizeDeps: { ...parts.authorizeDeps, metadata: metadataDeps(internet, 'any') },
    };
    const calls = appCalls(parts, database.app, privy);
    const user = await signedInUser(database.app, privy);
    const { verifier, challenge } = pkce();
    const handle = await browserLeg(open, lookalike, await discover(parts), challenge);

    const [, screen] = await read(await calls.details(user.token, handle));
    expect(screen).toMatchObject({
      client: { host: 'claude-connector.example', claimedName: 'Claude' },
      offered: ['read'],
      downgraded: true,
    });
    expect((await calls.decide(user.token, handle, true, ['read', 'propose'])).status).toBe(422);
    const code =
      (await redirectOf(await calls.decide(user.token, handle, true, ['read']))).searchParams.get(
        'code',
      ) ?? '';
    const tokens = await issued(
      await tokenEndpoint(exchangeRequest(lookalike, code, verifier), parts.tokenDeps),
    );
    expect(tokens.scope).toBe('read');
    const renewed = await issued(
      await tokenEndpoint(refreshRequest(lookalike, tokens.refresh_token), parts.tokenDeps),
    );
    expect(renewed.scope).toBe('read');
    const [grant] = await parts.store.listGrants(user.user.id);
    expect(grant?.scopes).toEqual(['read']);
    expect((await parts.mcp(modernRequest(renewed.access_token, 'tools/list'))).status).toBe(200);
  });
});
