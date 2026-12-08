import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../../src/client.ts';
import { oauthStore } from '../../src/oauth/oauth-store.ts';
import { MAX_WAITING_REQUESTS, type OAuthStore } from '../../src/oauth/oauth-types.ts';
import { newUser } from '../support/fixtures.ts';
import {
  approvedGrant,
  CLIENT,
  connectedGrant,
  pair,
  randomHash,
  REQUEST,
  type StoreUnderTest,
} from '../support/oauth-contract-support.ts';
import {
  startRealDatabase,
  TEST_DATABASE_URL,
  waitForBlocked,
  type RealDatabase,
} from './support/real-database.ts';

/**
 * The OAuth store's races, on separate sessions whose transactions truly
 * overlap: one authorization code redeemed twice at once, and one refresh
 * token rotated twice at once (Better Auth's GHSA-7w99-5wm4-3g79 and
 * GHSA-392p-2q2v-4372 were exactly these); a user's last waiting place
 * taken twice at once; two approvals of one user connecting at once. Each
 * lines its callers up behind the lock it relies on, waits until all are
 * blocked, then lets go. Without the lock (`for update` in redeemCode or
 * rotateRefreshToken, the per-user lock in the request trigger or in
 * saveTokens) its test fails. Runs only when TEST_DATABASE_URL is set.
 */

let database: RealDatabase;
let clients: Db[] = [];

function storeOn(i: number): OAuthStore {
  return oauthStore(clients[i] ?? database.owner);
}

function subject(): StoreUnderTest {
  return {
    store: storeOn(0),
    advance: () => undefined,
    newUser: async () => (await newUser(clients[0] ?? database.owner)).id,
  };
}

describe.skipIf(TEST_DATABASE_URL === undefined)('OAuth races on a real Postgres', () => {
  beforeAll(async () => {
    database = await startRealDatabase(TEST_DATABASE_URL ?? '');
    clients = await Promise.all([database.connectApp(), database.connectApp()]);
  });

  afterAll(async () => {
    await database.stop();
  });

  it('redeems a code once when two exchanges arrive together, and the second revokes its grant', async () => {
    const run = subject();
    const { grant, code } = await approvedGrant(run, await run.newUser());
    const gate = await database.hold(
      (tx) => tx`select 1 from voxsol.oauth_codes where code_hash = ${code} for update`,
    );
    const calls = [storeOn(0).redeemCode(code), storeOn(1).redeemCode(code)];
    expect(await waitForBlocked(database.owner, 2), 'redemptions never both blocked').toBe(true);
    await gate.release();
    const redeemed = await Promise.all(calls);
    expect(redeemed.map((result) => result.status).sort()).toEqual(['ok', 'reused']);
    expect(await storeOn(0).saveTokens(grant.id, pair().records)).toBe(false);
  });

  it('rotates a refresh token once when two refreshes arrive together, and the second revokes its grant', async () => {
    const run = subject();
    const { grant, tokens } = await connectedGrant(run, await run.newUser());
    const gate = await database.hold(
      (tx) => tx`select 1 from voxsol.oauth_tokens where token_hash = ${tokens.refresh} for update`,
    );
    const next = [pair(), pair()];
    const calls = [
      storeOn(0).rotateRefreshToken(tokens.refresh, CLIENT, next[0]?.records ?? []),
      storeOn(1).rotateRefreshToken(tokens.refresh, CLIENT, next[1]?.records ?? []),
    ];
    expect(await waitForBlocked(database.owner, 2), 'refreshes never both blocked').toBe(true);
    await gate.release();
    const rotated = await Promise.all(calls);
    expect(rotated.map((result) => result.status).sort()).toEqual(['ok', 'reused']);
    for (const pairOf of next) expect(await storeOn(0).findAccessToken(pairOf.access)).toBeNull();
    expect(await storeOn(0).listGrants(grant.userId)).toEqual([]);
  });

  it('gives a user’s last waiting place to exactly one of many requests opened at once', async () => {
    const run = subject();
    const userId = await run.newUser();
    for (let n = 1; n < MAX_WAITING_REQUESTS; n += 1) {
      expect(await storeOn(0).savePendingRequest(randomHash(), REQUEST, userId, 600)).toBe('saved');
    }
    const gate = await database.hold(
      (tx) =>
        tx`select pg_advisory_xact_lock(hashtextextended(${`voxsol.oauth_requests:${userId}`}, 0))`,
    );
    const calls = clients.map((_client, i) =>
      storeOn(i).savePendingRequest(randomHash(), REQUEST, userId, 600),
    );
    expect(
      await waitForBlocked(database.owner, clients.length),
      'requests never all blocked on the user’s lock',
    ).toBe(true);
    await gate.release();
    const saved = await Promise.all(calls);
    expect(saved.filter((result) => result === 'saved')).toHaveLength(1);
    expect(saved.filter((result) => result === 'too_many')).toHaveLength(clients.length - 1);
  });

  it('connects one of two approvals completing at once (two machines), without a deadlock', async () => {
    const run = subject();
    const userId = await run.newUser();
    const [first, second] = [await approvedGrant(run, userId), await approvedGrant(run, userId)];
    for (const { code } of [first, second]) await storeOn(0).redeemCode(code);
    const gate = await database.hold(
      (tx) =>
        tx`select pg_advisory_xact_lock(hashtextextended(${`voxsol.oauth_grants:${userId}:${CLIENT}`}, 0))`,
    );
    const calls = [
      storeOn(0).saveTokens(first.grant.id, pair().records),
      storeOn(1).saveTokens(second.grant.id, pair().records),
    ];
    expect(await waitForBlocked(database.owner, 2), 'connections never both blocked').toBe(true);
    await gate.release();
    expect((await Promise.all(calls)).sort()).toEqual([false, true]);
    expect(await storeOn(0).listGrants(userId)).toHaveLength(1);
  });
});
