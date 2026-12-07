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
import { appCalls, consentHandle, redirectOf, signedInUser } from './consent-support';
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

async function setup(client: TestClient = CLAUDE) {
  const parts = oauthParts();
  const { verifier, challenge } = pkce();
  const handle = await consentHandle(parts, client, challenge);
  const calls = appCalls(parts, database.app, privy);
  const user = await signedInUser(database.app, privy);
  return { parts, verifier, handle, calls, user };
}

describe('the consent page: who may see and decide a request', () => {
  it('needs a Privy access token, and a user who has completed first use', async () => {
    const { calls, handle } = await setup();
    expect(await read(await calls.details(undefined, handle))).toEqual([
      401,
      { error: 'unauthorized' },
      'no-store',
    ]);
    const privyUserId = newPrivyUserId();
    await upsertUser(database.app, privyUserId);
    const fresh = await privy.tokenFor(privyUserId);
    expect((await calls.details(fresh, handle)).status).toBe(403);
    expect(await read(await calls.decide(fresh, handle, true, ['read']))).toEqual([
      403,
      { error: 'onboarding_required' },
      'no-store',
    ]);
  });

  it("shows the registered client's name, the host of its client ID and where the code goes", async () => {
    const { calls, handle, user } = await setup();
    expect(await read(await calls.details(user.token, handle))).toEqual([
      200,
      {
        client: { host: 'claude.ai', name: 'Claude' },
        redirectHost: 'claude.ai',
        loopback: false,
        offered: ['read', 'propose'],
        downgraded: false,
      },
      'no-store',
    ]);
  });

  it('flags a loopback redirect, where any program on the computer could be listening', async () => {
    const { calls, handle, user } = await setup(CLAUDE_CODE);
    const [, body] = await read(await calls.details(user.token, handle));
    expect(body).toMatchObject({
      client: { name: 'Claude Code' },
      redirectHost: 'localhost',
      loopback: true,
      offered: ['read'],
      downgraded: true,
    });
  });

  it('belongs to the first user who opens it: a second user can neither see nor decide it', async () => {
    const { calls, handle, user } = await setup();
    expect((await calls.details(user.token, handle)).status).toBe(200);
    const other = await signedInUser(database.app, privy);
    expect(await read(await calls.details(other.token, handle))).toEqual([
      404,
      { error: 'request_unknown' },
      'no-store',
    ]);
    expect((await calls.decide(other.token, handle, true, ['read'])).status).toBe(404);
    expect((await calls.decide(user.token, handle, true, ['read'])).status).toBe(200);
  });

  it('refuses a decision from another site, or without the token, so a forged form does nothing', async () => {
    const { calls, handle, user } = await setup();
    const crossSite = await calls.decide(
      user.token,
      handle,
      true,
      ['read', 'propose'],
      'https://evil.example',
    );
    expect(await read(crossSite)).toEqual([403, { error: 'forbidden_origin' }, 'no-store']);
    expect((await calls.decide(undefined, handle, true, ['read', 'propose'])).status).toBe(401);
    const peek = await calls.details(user.token, handle, 'https://evil.example');
    expect(peek.status).toBe(403);
    expect((await calls.details(user.token, handle)).status).toBe(200);
  });

  it('refuses a handle of the wrong shape before any lookup', async () => {
    const { calls, user } = await setup();
    expect((await calls.details(user.token, 'vxs_rq_short')).status).toBe(400);
  });
});

describe('the decision', () => {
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
    const code =
      (await redirectOf(await calls.decide(user.token, handle, true, ['read']))).searchParams.get(
        'code',
      ) ?? '';
    const tokens = await issued(
      await tokenEndpoint(exchangeRequest(CLAUDE, code, verifier), parts.tokenDeps),
    );
    expect(tokens.scope).toBe('read');
  });

  it('gives Claude Code read only: propose is refused even when ticked, and the token says read', async () => {
    const parts = oauthParts();
    const { verifier, challenge } = pkce();
    const handle = await consentHandle(parts, CLAUDE_CODE, challenge);
    const calls = appCalls(parts, database.app, privy);
    const user = await signedInUser(database.app, privy);
    expect((await calls.decide(user.token, handle, true, ['read', 'propose'])).status).toBe(422);
    const back = await redirectOf(await calls.decide(user.token, handle, true, ['read']));
    expect(back.origin + back.pathname).toBe(CLAUDE_CODE.redirectUri);
    const code = back.searchParams.get('code') ?? '';
    const tokens = await issued(
      await tokenEndpoint(exchangeRequest(CLAUDE_CODE, code, verifier), parts.tokenDeps),
    );
    expect(tokens.scope).toBe('read');
  });

  it("replaces the user's earlier grant to the same client: one entry, and the old tokens stop", async () => {
    const first = await setup();
    const back = await redirectOf(
      await first.calls.decide(first.user.token, first.handle, true, ['read']),
    );
    const code = back.searchParams.get('code') ?? '';
    const old = await issued(
      await tokenEndpoint(exchangeRequest(CLAUDE, code, first.verifier), first.parts.tokenDeps),
    );
    const again = await consentHandle(first.parts, CLAUDE, pkce().challenge);
    expect((await first.calls.decide(first.user.token, again, true, ['read'])).status).toBe(200);
    expect(await first.parts.store.listGrants(first.user.user.id)).toHaveLength(1);
    const call = await first.parts.mcp(modernRequest(old.access_token, 'tools/list'));
    expect(call.status).toBe(401);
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
    expect((await late.calls.details(late.user.token, late.handle)).status).toBe(404);
    expect(await parts.store.listGrants(user.user.id)).toHaveLength(1);
  });
});
