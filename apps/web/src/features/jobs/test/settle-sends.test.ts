import { getLedgerEntry, listSubmittedSends, markLedgerFinalized, type Db } from '@voxsol/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ServerChain } from '@/features/send/server/deps';
import {
  callsOf,
  checkedAndSigned,
  plannedOver,
  routeWorld,
  storedStatus,
  type RouteWorld,
} from '@/features/send/test/route-world';
import { HEIGHT, LIFETIME } from '@/features/send/test/server-world';
import type { ServerLog } from '@/observability/server-log';
import { testPrivy, type TestPrivy } from '@/server/test/support/route-requests';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from '@/server/test/support/test-database';
import { SETTLE_BUDGET_MS, SETTLE_PER_RUN, settleSends } from '../server/settle-sends';

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

/** A send its user approved and then closed the app on: submitted, and nobody following it. */
async function abandoned(world: RouteWorld) {
  const plan = await plannedOver(world);
  const { signed, signature } = await checkedAndSigned(world, plan, {
    token: 'SOL',
    amount: { value: '0.05', unit: 'token' },
  });
  await callsOf(world).submit(plan.proposalId, signed);
  return { id: plan.proposalId, signature };
}

function depsOver(chain: ServerChain, elapsed: () => number = () => 0) {
  const log = vi.fn<ServerLog>();
  const list = vi.fn((db: Db, limit: number) => listSubmittedSends(db, limit));
  return { log, list, deps: { list, chain: () => chain, log, logInfo: vi.fn(), elapsed } };
}

describe('settling sends nobody is following, in the daily housekeeping', () => {
  it('settles each by the status rule, with its ledger, and leaves what can still land', async () => {
    const landedWorld = await routeWorld(database, privy);
    const landed = await abandoned(landedWorld);
    const lostWorld = await routeWorld(database, privy);
    const lost = await abandoned(lostWorld);
    const waitingWorld = await routeWorld(database, privy);
    const waiting = await abandoned(waitingWorld);
    // One scripted chain answers for all three, as the server's one RPC would.
    const { chain } = landedWorld;
    chain.landed.set(landed.signature, { state: 'finalized', slot: 5n, failed: false });
    chain.heights.finalized = HEIGHT + LIFETIME + 1n;
    chain.landed.set(waiting.signature, { state: 'pending' });
    const { deps, list } = depsOver(chain);
    expect(await settleSends(database.app, {}, deps)).toBe(2);
    expect(list).toHaveBeenCalledWith(database.app, SETTLE_PER_RUN);
    expect(await storedStatus(landedWorld, landed.id)).toBe('finalized');
    expect(await storedStatus(lostWorld, lost.id)).toBe('failed');
    expect(await storedStatus(waitingWorld, waiting.id)).toBe('submitted');
    const ledger = await getLedgerEntry(database.app, lostWorld.user.id, lost.signature);
    expect(ledger?.status).toBe('failed');
  });

  it('leaves a send the RPC can’t read for the next run, and says how many', async () => {
    const world = await routeWorld(database, privy);
    const send = await abandoned(world);
    world.chain.statusFails = true;
    const { deps, log } = depsOver(world.chain);
    await settleSends(database.app, {}, deps);
    expect(await storedStatus(world, send.id)).toBe('submitted');
    const line = log.mock.calls.find(([event]) => event === 'jobs.settle_unreadable');
    expect(line?.[1]?.unreadable).toBeGreaterThan(0);
  });

  it('settles those behind one the database refuses, and still says the run failed', async () => {
    const stuckWorld = await routeWorld(database, privy);
    const stuck = await abandoned(stuckWorld);
    const behindWorld = await routeWorld(database, privy);
    const behind = await abandoned(behindWorld);
    const { chain } = behindWorld;
    chain.landed.set(stuck.signature, { state: 'finalized', slot: 5n, failed: false });
    chain.landed.set(behind.signature, { state: 'finalized', slot: 6n, failed: false });
    // The stuck one's ledger entry is already final, which the database never lets happen twice.
    await markLedgerFinalized(database.app, stuckWorld.user.id, stuck.signature, '4');
    const { deps, log } = depsOver(chain);
    await expect(settleSends(database.app, {}, deps)).rejects.toMatchObject({
      name: 'DbError',
      code: 'invalid_transition',
    });
    expect(await storedStatus(stuckWorld, stuck.id)).toBe('submitted');
    expect(await storedStatus(behindWorld, behind.id)).toBe('finalized');
    expect(log).toHaveBeenCalledWith('jobs.settle_failed', { failed: 1, settled: 1 });
  });

  it('starts no send past its time budget', async () => {
    const world = await routeWorld(database, privy);
    const send = await abandoned(world);
    world.chain.landed.set(send.signature, { state: 'finalized', slot: 5n, failed: false });
    let now = 0;
    const { deps } = depsOver(world.chain, () => {
      now += SETTLE_BUDGET_MS + 1;
      return now;
    });
    expect(await settleSends(database.app, {}, deps)).toBe(0);
    expect(await storedStatus(world, send.id)).toBe('submitted');
  });
});
