import { upsertUser } from '@voxsol/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  newPrivyUserId,
  read,
  testPrivy,
  type TestPrivy,
} from '@/server/test/support/route-requests';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from '@/server/test/support/test-database';
import { tokenEndpoint } from '../token-endpoint';
import {
  appCalls,
  consentFragment,
  openedHandle,
  redirectOf,
  signedInUser,
} from './consent-support';
import { modernRequest } from './mcp-client';
import { exchangeRequest, issued, oauthParts, type TestClient } from './harness';
import { CLAUDE, CLAUDE_CODE, CONFIG, pkce } from './support';

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

/** A request opened by a signed-in user, ready to decide, and the PKCE verifier Claude keeps. */
async function setup(client: TestClient = CLAUDE) {
  const parts = oauthParts();
  const { verifier, challenge } = pkce();
  const calls = appCalls(parts, database.app, privy);
  const user = await signedInUser(database.app, privy);
  const handle = await openedHandle(
    calls,
    user.token,
    await consentFragment(parts, client, challenge),
  );
  return { parts, verifier, handle, calls, user };
}

/** Another request of the same user's to the same client, with its own verifier. */
async function another(first: Awaited<ReturnType<typeof setup>>) {
  const { verifier, challenge } = pkce();
  const fragment = await consentFragment(first.parts, CLAUDE, challenge);
  return { verifier, handle: await openedHandle(first.calls, first.user.token, fragment) };
}

describe('the decision', () => {
  it('needs first use', async () => {
    const { calls, handle } = await setup();
    const privyUserId = newPrivyUserId();
    await upsertUser(database.app, privyUserId);
    const fresh = await privy.tokenFor(privyUserId);
    expect(await read(await calls.decide(fresh, handle, true, ['read']))).toEqual([
      403,
      { error: 'onboarding_required' },
      'no-store',
    ]);
  });

  it('approves: back to the exact redirect URI with a code, the state and iss; the code then exchanges', async () => {
    const { calls, handle, user, parts, verifier } = await setup();
    const location = await redirectOf(
      await calls.decide(user.token, handle, true, ['read', 'propose']),
    );
    expect(location.origin + location.pathname).toBe(CLAUDE.redirectUri);
    expect([...location.searchParams.keys()]).toEqual(['code', 'state', 'iss']);
    expect(location.searchParams.get('state')).toBe('claude-state-1');
    expect(location.searchParams.get('iss')).toBe('https://voxsol.app');
    const code = location.searchParams.get('code') ?? '';
    const tokens = await issued(
      await tokenEndpoint(exchangeRequest(CLAUDE, code, verifier), parts.tokenDeps),
    );
    expect(tokens.scope).toBe('read propose');
    const [grant] = await parts.store.listGrants(user.user.id);
    expect(grant).toMatchObject({
      userId: user.user.id,
      clientId: CLAUDE.clientId,
      resource: CONFIG.resource,
    });
    // Ninety days from consent, however often it is refreshed.
    expect((grant?.expiresAt ?? 0) - (grant?.createdAt ?? 0)).toBe(90 * 24 * 3600 * 1000);
  });

  it('grants less when the user unticks propose', async () => {
    const { calls, handle, user, parts, verifier } = await setup();
    const back = await redirectOf(await calls.decide(user.token, handle, true, ['read']));
    const code = back.searchParams.get('code') ?? '';
    const tokens = await issued(
      await tokenEndpoint(exchangeRequest(CLAUDE, code, verifier), parts.tokenDeps),
    );
    expect(tokens.scope).toBe('read');
  });

  it('gives Claude Code read only: propose is refused even when ticked, and the token says read', async () => {
    const { calls, handle, user, parts, verifier } = await setup(CLAUDE_CODE);
    expect((await calls.decide(user.token, handle, true, ['read', 'propose'])).status).toBe(422);
    const back = await redirectOf(await calls.decide(user.token, handle, true, ['read']));
    expect(back.origin + back.pathname).toBe(CLAUDE_CODE.redirectUri);
    const code = back.searchParams.get('code') ?? '';
    const tokens = await issued(
      await tokenEndpoint(exchangeRequest(CLAUDE_CODE, code, verifier), parts.tokenDeps),
    );
    expect(tokens.scope).toBe('read');
  });

  it("replaces the user's earlier grant only when the new one connects: an approval alone stops nothing", async () => {
    const first = await setup();
    const back = await redirectOf(
      await first.calls.decide(first.user.token, first.handle, true, ['read']),
    );
    const old = await issued(
      await tokenEndpoint(
        exchangeRequest(CLAUDE, back.searchParams.get('code') ?? '', first.verifier),
        first.parts.tokenDeps,
      ),
    );
    const newer = await another(first);
    const approved = await redirectOf(
      await first.calls.decide(first.user.token, newer.handle, true, ['read']),
    );
    // Approved (perhaps on a forwarded link) but not exchanged: the working connection stays.
    expect(await first.parts.store.listGrants(first.user.user.id)).toHaveLength(1);
    const stillWorks = await first.parts.mcp(modernRequest(old.access_token, 'tools/list'));
    expect(stillWorks.status).toBe(200);
    const newCode = approved.searchParams.get('code') ?? '';
    await issued(
      await tokenEndpoint(exchangeRequest(CLAUDE, newCode, newer.verifier), first.parts.tokenDeps),
    );
    expect(await first.parts.store.listGrants(first.user.user.id)).toHaveLength(1);
    const call = await first.parts.mcp(modernRequest(old.access_token, 'tools/list'));
    expect(call.status).toBe(401);
  });

  it('a failed exchange of a new approval leaves the working connection alone', async () => {
    const first = await setup();
    const back = await redirectOf(
      await first.calls.decide(first.user.token, first.handle, true, ['read']),
    );
    const old = await issued(
      await tokenEndpoint(
        exchangeRequest(CLAUDE, back.searchParams.get('code') ?? '', first.verifier),
        first.parts.tokenDeps,
      ),
    );
    const newer = await another(first);
    const approved = await redirectOf(
      await first.calls.decide(first.user.token, newer.handle, true, ['read']),
    );
    // Someone holding the code but not the verifier: refused, and the new grant dies instead.
    const wrong = exchangeRequest(CLAUDE, approved.searchParams.get('code') ?? '', pkce().verifier);
    expect((await tokenEndpoint(wrong, first.parts.tokenDeps)).status).toBe(400);
    const call = await first.parts.mcp(modernRequest(old.access_token, 'tools/list'));
    expect(call.status).toBe(200);
  });

  it('refuses an approval without read, and leaves the request to decide again', async () => {
    const { calls, handle, user } = await setup();
    expect(await read(await calls.decide(user.token, handle, true, ['propose']))).toEqual([
      422,
      { error: 'scope_not_offered' },
      'no-store',
    ]);
    expect((await calls.decide(user.token, handle, true, ['read'])).status).toBe(200);
  });

  it('denies: access_denied to the client with state and iss, and no grant', async () => {
    const { calls, handle, user, parts } = await setup();
    const location = await redirectOf(await calls.decide(user.token, handle, false, []));
    expect(Object.fromEntries(location.searchParams)).toEqual({
      error: 'access_denied',
      state: 'claude-state-1',
      iss: 'https://voxsol.app',
    });
    expect(await parts.store.listGrants(user.user.id)).toEqual([]);
  });

  it('is taken once: a second decision, or one after ten minutes, finds nothing', async () => {
    const { calls, handle, user, parts } = await setup();
    expect((await calls.decide(user.token, handle, true, ['read'])).status).toBe(200);
    expect((await calls.decide(user.token, handle, true, ['read'])).status).toBe(404);
    const late = await setup();
    late.parts.clock.advance(CONFIG.lifetimes.requestSeconds);
    expect((await late.calls.decide(late.user.token, late.handle, true, ['read'])).status).toBe(
      404,
    );
    // Approved once, and not yet exchanged: no connected app, and no event either.
    expect(await parts.store.listGrants(user.user.id)).toHaveLength(0);
    expect(await parts.store.listConnectionEvents(user.user.id, 10)).toEqual([]);
  });
});
