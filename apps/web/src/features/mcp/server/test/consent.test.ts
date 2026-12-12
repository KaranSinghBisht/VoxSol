import { requestAccountDeletion, upsertUser } from '@voxsol/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  newPrivyUserId,
  post,
  read,
  routeDeps,
  testPrivy,
  type TestPrivy,
} from '@/server/test/support/route-requests';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from '@/server/test/support/test-database';
import { consentOpenRoute } from '../consent-open';
import { appCalls, consentFragment, openedHandle, signedInUser } from './consent-support';
import { oauthParts, type TestClient } from './harness';
import { CLAUDE, CLAUDE_CODE, CONFIG, pkce } from './support';

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

/** A signed-in user's consent page with Claude's checked parameters in its fragment. */
async function setup(client: TestClient = CLAUDE) {
  const parts = oauthParts();
  const { challenge } = pkce();
  const fragment = await consentFragment(parts, client, challenge);
  const calls = appCalls(parts, database.app, privy);
  const user = await signedInUser(database.app, privy);
  return { parts, fragment, calls, user };
}

describe('opening a request on the consent page', () => {
  it('needs a Privy access token, and a user who has completed first use', async () => {
    const { calls, fragment } = await setup();
    expect(await read(await calls.open(undefined, fragment))).toEqual([
      401,
      { error: 'unauthorized' },
      'no-store',
    ]);
    const privyUserId = newPrivyUserId();
    await upsertUser(database.app, privyUserId);
    const fresh = await privy.tokenFor(privyUserId);
    expect(await read(await calls.open(fresh, fragment))).toEqual([
      403,
      { error: 'onboarding_required' },
      'no-store',
    ]);
  });

  it("answers the handle and the screen: the compiled client's name, its host and where the code goes", async () => {
    const { calls, fragment, user } = await setup();
    const [status, body] = await read(await calls.open(user.token, fragment));
    expect([status, body]).toEqual([
      200,
      {
        request: expect.stringMatching(/^vxs_rq_[A-Za-z0-9_-]{43}$/) as unknown,
        client: { host: 'claude.ai', name: 'Claude' },
        redirectHost: 'claude.ai',
        loopback: false,
        offered: ['read', 'propose'],
        downgraded: false,
      },
    ]);
    expect(JSON.stringify(body)).not.toContain('claude-state-1');
  });

  it('flags a loopback redirect, where any program on the computer could be listening', async () => {
    const { calls, fragment, user } = await setup(CLAUDE_CODE);
    const [, body] = await read(await calls.open(user.token, fragment));
    expect(body).toMatchObject({
      client: { name: 'Claude Code' },
      redirectHost: 'localhost',
      loopback: true,
      offered: ['read'],
      downgraded: true,
    });
  });

  it('checks the fragment again, since anyone can write one: a tampered request stores nothing', async () => {
    const { calls, fragment, user } = await setup();
    const tampered = [
      { ...fragment, client_id: 'https://claude.ai/oauth/other-client' },
      { ...fragment, redirect_uri: 'https://claude.ai/api/mcp/elsewhere' },
      { ...fragment, redirect_uri: 'https://attacker.example/callback' },
      { ...fragment, code_challenge: 'short' },
      { ...fragment, state: 'line\nbreak' },
      { ...fragment, scope: 'read '.repeat(40) },
    ];
    for (const params of tampered) {
      expect(await read(await calls.open(user.token, params))).toEqual([
        400,
        { error: 'request_invalid' },
        'no-store',
      ]);
    }
    const extra = await calls.open(user.token, { ...fragment, resource: 'https://evil.example' });
    expect(extra.status).toBe(400);
    // None of them took a place: all five are still free.
    for (let place = 0; place < 5; place += 1) await openedHandle(calls, user.token, fragment);
  });

  it('refuses a client that has left the compiled list since', async () => {
    const { parts, fragment, user } = await setup();
    const route = consentOpenRoute({ config: CONFIG, storeFor: () => parts.store, clients: [] });
    const { deps } = routeDeps(privy, database.app);
    const response = await route(
      post('/api/mcp/consent/open', fragment, { token: user.token }),
      deps,
    );
    expect(await read(response)).toEqual([400, { error: 'request_invalid' }, 'no-store']);
  });

  it('keeps at most 5 waiting per user; another user opening the same link gets their own', async () => {
    const { calls, fragment, user } = await setup();
    const handles = [];
    for (let place = 0; place < 5; place += 1) {
      handles.push(await openedHandle(calls, user.token, fragment));
    }
    expect(await read(await calls.open(user.token, fragment))).toEqual([
      409,
      { error: 'too_many_waiting' },
      'no-store',
    ]);
    const other = await signedInUser(database.app, privy);
    const theirs = await openedHandle(calls, other.token, fragment);
    expect(handles).not.toContain(theirs);
    expect((await calls.decide(other.token, handles[0] ?? '', true, ['read'])).status).toBe(404);
  });

  it('refuses a call from another site, or without the token, so a forged form does nothing', async () => {
    const { calls, fragment, user } = await setup();
    const crossSite = await calls.open(user.token, fragment, 'https://evil.example');
    expect(await read(crossSite)).toEqual([403, { error: 'forbidden_origin' }, 'no-store']);
    const handle = await openedHandle(calls, user.token, fragment);
    const decided = await calls.decide(user.token, handle, true, ['read'], 'https://evil.example');
    expect(decided.status).toBe(403);
    expect((await calls.decide(undefined, handle, true, ['read'])).status).toBe(401);
    expect((await calls.decide(user.token, 'vxs_rq_short', true, ['read'])).status).toBe(400);
  });
});
describe('a connection while the account is being deleted', () => {
  it('refuses to open a connection while the account is being deleted', async () => {
    const { calls, fragment, user } = await setup();
    await requestAccountDeletion(database.app, user.user.id);
    expect(await read(await calls.open(user.token, fragment))).toEqual([
      409,
      { error: 'deletion_requested' },
      'no-store',
    ]);
  });

  it('refuses a decision after the user has asked to delete the account', async () => {
    const { calls, fragment, user } = await setup();
    const handle = await openedHandle(calls, user.token, fragment);
    await requestAccountDeletion(database.app, user.user.id);
    expect(await read(await calls.decide(user.token, handle, true, ['read', 'propose']))).toEqual([
      409,
      { error: 'deletion_requested' },
      'no-store',
    ]);
  });
});
