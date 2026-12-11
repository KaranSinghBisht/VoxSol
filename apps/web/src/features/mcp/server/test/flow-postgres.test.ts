import { oauthStore, verifyAuditChain } from '@voxsol/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ServerLog } from '@/observability/server-log';
import { read, testPrivy, type TestPrivy } from '@/server/test/support/route-requests';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from '@/server/test/support/test-database';
import { authorize } from '../authorize';
import { mcpEndpoint } from '../mcp-endpoint';
import { secretHash } from '../secrets';
import { tokenEndpoint } from '../token-endpoint';
import { liveToolDeps } from '../tools/live-deps';
import { appCalls, redirectOf, signedInUser } from './consent-support';
import { authorizeRequest, exchangeRequest, issued, refreshRequest } from './harness';
import { legacyInitialize, legacyRequest, rpcMessage } from './mcp-client';
import { CLAUDE, fragmentOf, LIVE_CONFIG, pkce } from './support';
import { HOLDINGS } from './tool-deps';

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

/** The live wiring over PGlite: the Postgres store, the live tools (balances stubbed: no network). */
function postgresParts() {
  const store = oauthStore(database.app);
  const config = LIVE_CONFIG;
  const toolDeps = { ...liveToolDeps(database.app, {}), holdings: () => Promise.resolve(HOLDINGS) };
  const budget = () => ({ ok: true as const });
  const mcp = mcpEndpoint({ config, store, budget, log: vi.fn<ServerLog>(), toolDeps });
  const tokenDeps = { config, store, log: vi.fn<ServerLog>() };
  return { store, config, mcp, tokenDeps, authorizeDeps: { config } };
}

/** Every OAuth row, as the owner sees it, as text. */
async function everyOAuthRow(): Promise<string> {
  const rows = await database.asOwner(
    (sql) => sql<{ dump: unknown }[]>`
      select jsonb_build_array(
        (select jsonb_agg(r) from voxsol.oauth_requests r),
        (select jsonb_agg(g) from voxsol.oauth_grants g),
        (select jsonb_agg(c) from voxsol.oauth_codes c),
        (select jsonb_agg(t) from voxsol.oauth_tokens t)
      ) as dump
    `,
  );
  return JSON.stringify(rows[0]?.dump);
}

async function connectClaude(parts: ReturnType<typeof postgresParts>, token: string) {
  const calls = appCalls(parts, database.app, privy);
  const { verifier, challenge } = pkce();
  const authorized = await authorize(
    authorizeRequest(CLAUDE, challenge, { scope: 'read' }),
    parts.authorizeDeps,
  );
  const [status, screen] = await read(await calls.open(token, fragmentOf(authorized)));
  expect([status, screen]).toMatchObject([200, { client: { name: 'Claude' }, offered: ['read'] }]);
  const handle = (screen as { request: string }).request;
  const back = await redirectOf(await calls.decide(token, handle, true, ['read']));
  const code = back.searchParams.get('code') ?? '';
  const tokens = await issued(
    await tokenEndpoint(exchangeRequest(CLAUDE, code, verifier), parts.tokenDeps),
  );
  return { calls, handle, code, tokens };
}

describe('the live wiring on Postgres (PGlite), end to end', () => {
  it('connects Claude read-only, serves the read tools, lists and disconnects it, and stores hashes only', async () => {
    const parts = postgresParts();
    const user = await signedInUser(database.app, privy);
    const challenge = (await parts.mcp(legacyInitialize(null))).headers.get('www-authenticate');
    expect(challenge).toContain('scope="read"');
    const { calls, handle, code, tokens } = await connectClaude(parts, user.token);
    expect(tokens.scope).toBe('read');

    await parts.mcp(legacyInitialize(tokens.access_token));
    const listed = await rpcMessage(
      await parts.mcp(legacyRequest(tokens.access_token, 'tools/list')),
    );
    const names = (listed as { result: { tools: { name: string }[] } }).result.tools.map(
      (t) => t.name,
    );
    expect(names.sort()).toEqual([
      'cancel_request',
      'find_token',
      'get_activity',
      'get_approval_status',
      'get_limits',
      'get_portfolio',
      'get_quote',
      'list_contacts',
      'pause_ai',
      'propose_send',
      'propose_swap',
    ]);
    const portfolio = await rpcMessage(
      await parts.mcp(
        legacyRequest(tokens.access_token, 'tools/call', { name: 'get_portfolio', arguments: {} }),
      ),
    );
    const wallet = user.user.walletAddress ?? '';
    expect(portfolio).toMatchObject({
      result: { structuredContent: { wallet: `${wallet.slice(0, 4)}…${wallet.slice(-4)}` } },
    });
    expect(JSON.stringify(portfolio)).not.toContain(wallet);

    const [, before] = await read(await calls.apps(user.token));
    expect(before).toMatchObject({ apps: [{ name: 'Claude', scopes: ['read'] }] });
    expect(
      (before as { apps: { lastUsedAt: string | null }[] }).apps[0]?.lastUsedAt,
    ).not.toBeNull();

    const dump = await everyOAuthRow();
    for (const secret of [handle, code, tokens.access_token, tokens.refresh_token]) {
      expect(dump).not.toContain(secret);
    }
    expect(dump).not.toContain('vxs_');
    expect(dump).toContain(secretHash(tokens.access_token));

    const grantId = (before as { apps: { grantId: string }[] }).apps[0]?.grantId ?? '';
    expect((await calls.revoke(user.token, grantId)).status).toBe(200);
    expect((await parts.mcp(legacyRequest(tokens.access_token, 'tools/list'))).status).toBe(401);
    const refused = await tokenEndpoint(
      refreshRequest(CLAUDE, tokens.refresh_token),
      parts.tokenDeps,
    );
    expect(refused.status).toBe(400);

    const chain = await database.app<{ kind: string }[]>`
      select kind from voxsol.audit_log where user_id = ${user.user.id} order by seq
    `;
    expect(chain.map((row) => row.kind).slice(-2)).toEqual(['mcp_connect', 'mcp_revoke']);
    expect(await verifyAuditChain(database.app, user.user.id)).toMatchObject({ ok: true });
  });

  it('keeps a working connection when a second approval is made but never exchanged', async () => {
    const parts = postgresParts();
    const user = await signedInUser(database.app, privy);
    const first = await connectClaude(parts, user.token);
    const { challenge } = pkce();
    const fragment = fragmentOf(
      await authorize(authorizeRequest(CLAUDE, challenge, { scope: 'read' }), parts.authorizeDeps),
    );
    const [, opened] = await read(await first.calls.open(user.token, fragment));
    const again = (opened as { request: string }).request;
    expect((await first.calls.decide(user.token, again, true, ['read'])).status).toBe(200);
    const call = await parts.mcp(legacyRequest(first.tokens.access_token, 'tools/list'));
    expect(call.status).toBe(200);
    expect(await parts.store.listGrants(user.user.id)).toHaveLength(1);
  });
});
