import { randomUUID } from 'node:crypto';
import { DbError, getLedgerEntry } from '@voxsol/db';
import { TOKENS } from '@voxsol/intents/tokens';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ServerLog } from '@/observability/server-log';
import { auditWriterFor } from '@/server/audit-trail';
import { testPrivy, type TestPrivy } from '@/server/test/support/route-requests';
import {
  ageProposal,
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from '@/server/test/support/test-database';
import { dbSwapStore } from '../server/db-store';
import type { ClaimRecord, IssuedSwap, SwapSettlement } from '../server/deps';
import { approvedLegs, swapLedgerEntry, type SimulationAudit } from '../server/records';
import { AMOUNT, MINIMUM } from './swap-fixtures';
import {
  checkedAndSigned,
  nextQuote,
  plannedSwap,
  storedSwapStatus,
  swapAuditOf,
  swapBody,
  swapCallsOf,
  swapRouteWorld,
  type SwapRouteWorld,
} from './swap-route-world';
import { strangerId } from './swap-world';

/**
 * The swap steps' store over the real schema (packages/db on an in-process
 * Postgres). The steps' own tests use a store in memory: these hold the
 * database to the answers that one gives.
 */

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

function storeOf(world: SwapRouteWorld) {
  return dbSwapStore({ db: world.db, audit: auditWriterFor(world.user.id, vi.fn<ServerLog>()) });
}

const issued = (n: number, more: Partial<IssuedSwap> = {}): IssuedSwap => ({
  messageHash: n.toString(16).padStart(64, '0'),
  lastValidBlockHeight: 1_000_225n,
  networkFee: 5_000n,
  accountDeposit: 0n,
  orderRequestId: `again-${String(n)}`,
  minOutput: MINIMUM,
  ...more,
});

const simulation = (n: number): SimulationAudit => ({
  changes: [],
  feeLamports: '5000',
  messageHash: issued(n).messageHash,
});

/** A swap's settlement as the status step writes it, with the approved legs. */
async function settlementOf(
  world: SwapRouteWorld,
  id: string,
  signature: string,
  end: { readonly slot: bigint; readonly failed?: boolean },
): Promise<SwapSettlement> {
  const swap = await storeOf(world).findProposal(world.user.id, id);
  if (swap === null) throw new Error('no such swap');
  const status = end.failed === true ? 'failed' : 'finalized';
  const legs = approvedLegs(swap, swap.minOutput, 5_000n);
  const ledger = swapLedgerEntry(swap, { signature, status, slot: end.slot, legs });
  return status === 'failed'
    ? { status, code: 'transaction_failed', slot: end.slot, ledger }
    : { status, slot: end.slot, ledger };
}

/** A claim of the transaction recorded as `issued(n)`. */
const claimOf = (n: number, finalizedHeight: bigint | null = null): ClaimRecord => ({
  finalizedHeight,
  signature: strangerId(n),
  claimed: { messageHash: issued(n).messageHash, lastValidBlockHeight: 1_000_225n },
  approval: {
    method: 'passkey',
    inputMint: TOKENS.USDC.mint,
    inputAmount: AMOUNT.toString(),
    outputMint: TOKENS.USDT.mint,
    minOutputAmount: MINIMUM.toString(),
    recipientAddress: null,
    maxFeeLamports: '1000000',
  },
});

/** A planned swap with `issued(n)` recorded, claimed by its store. */
async function claimedSwap(world: SwapRouteWorld, n: number) {
  const store = storeOf(world);
  const { proposalId } = await plannedSwap(world);
  await store.recordRequote(world.user.id, proposalId, issued(n), simulation(n));
  expect(await store.claim(world.user.id, proposalId, claimOf(n))).toEqual({ outcome: 'claimed' });
  return proposalId;
}

describe('recordRequote over the database', () => {
  it('records the fresh transaction with its simulation entry, once, and only while it may', async () => {
    const world = await swapRouteWorld(database, privy);
    const store = storeOf(world);
    const { proposalId: id } = await plannedSwap(world);
    const record = (n: number, to = id) =>
      store.recordRequote(world.user.id, to, issued(n), simulation(n));
    expect(await record(1)).toBe('recorded');
    const simulated = (await swapAuditOf(world)).filter((row) => row.kind === 'simulation');
    expect(simulated).toHaveLength(2);
    expect(simulated[1]?.data).toMatchObject({ messageHash: issued(1).messageHash });
    expect(await record(1)).toBe('reissue_limit');
    for (let n = 2; n <= 19; n += 1) expect(await record(n)).toBe('recorded');
    // The plan's own transaction and these nineteen: the database takes no twenty-first.
    expect(await record(99)).toBe('reissue_limit');
    expect(await store.issuedTransactions(world.user.id, id)).toHaveLength(20);
    const late = await plannedSwap(world);
    await ageProposal(database, late.proposalId, 11);
    expect(await record(5, late.proposalId)).toBe('expired');
    const off = await plannedSwap(world);
    await store.cancel(world.user.id, off.proposalId);
    expect(await record(6, off.proposalId)).toBe('not_pending');
  });

  it('throws what isn’t one of its refusals: a proposal that isn’t the user’s', async () => {
    const world = await swapRouteWorld(database, privy);
    const gone = storeOf(world).recordRequote(
      world.user.id,
      randomUUID(),
      issued(1),
      simulation(1),
    );
    await expect(gone).rejects.toBeInstanceOf(DbError);
    await expect(gone).rejects.toMatchObject({ code: 'proposal_not_found' });
  });

  it('keeps Jupiter’s own height with the quote that stated one, and none with one that didn’t', async () => {
    const world = await swapRouteWorld(database, privy);
    const store = storeOf(world);
    const { proposalId: id } = await plannedSwap(world);
    const stated = issued(1, { quoteLastValidBlockHeight: 1_000_100n });
    await store.recordRequote(world.user.id, id, stated, simulation(1));
    await store.recordRequote(world.user.id, id, issued(2), simulation(2));
    const [, first, second] = await store.issuedTransactions(world.user.id, id);
    expect(first).toEqual(stated);
    expect(second).toEqual(issued(2, { quoteLastValidBlockHeight: null }));
  });
});

describe('claim over the database', () => {
  it('names each refusal: past the 10 minutes, called off, and another action on its way', async () => {
    const world = await swapRouteWorld(database, privy);
    const store = storeOf(world);
    const late = await plannedSwap(world);
    const off = await plannedSwap(world);
    await store.recordRequote(world.user.id, late.proposalId, issued(1), simulation(1));
    await store.recordRequote(world.user.id, off.proposalId, issued(2), simulation(2));
    await ageProposal(database, late.proposalId, 11);
    await store.cancel(world.user.id, off.proposalId);
    const claim = (id: string, n: number, height: bigint | null = null) =>
      store.claim(world.user.id, id, claimOf(n, height));
    expect(await claim(late.proposalId, 1)).toEqual({ outcome: 'expired' });
    expect(await claim(off.proposalId, 2)).toEqual({ outcome: 'not_claimable' });
    expect(await storedSwapStatus(world, off.proposalId)).toBe('cancelled');
  });

  it('gives the claim to one of two swaps, and to the second once the first can’t land', async () => {
    const world = await swapRouteWorld(database, privy);
    const store = storeOf(world);
    const waiting = await plannedSwap(world);
    await store.recordRequote(world.user.id, waiting.proposalId, issued(2), simulation(2));
    const first = await claimedSwap(world, 1);
    const claim = (height: bigint | null) =>
      store.claim(world.user.id, waiting.proposalId, claimOf(2, height));
    expect(await claim(null)).toEqual({ outcome: 'in_flight' });
    await ageProposal(database, first, 3);
    // Without a height, or at the first one's last block, it may still land.
    expect(await claim(null)).toEqual({ outcome: 'in_flight' });
    expect(await claim(1_000_225n)).toEqual({ outcome: 'in_flight' });
    expect(await claim(1_000_226n)).toEqual({ outcome: 'claimed' });
  });

  it('gives the swap as it stands to a second claim, with the signature that won', async () => {
    const world = await swapRouteWorld(database, privy);
    const id = await claimedSwap(world, 1);
    const again = await storeOf(world).claim(world.user.id, id, {
      ...claimOf(1),
      signature: strangerId(8),
    });
    expect(again).toMatchObject({
      outcome: 'already_claimed',
      proposal: { id, status: 'submitted', signature: strangerId(1), from: 'USDC', to: 'USDT' },
    });
    const kinds = (await swapAuditOf(world)).map((row) => row.kind);
    expect(kinds.filter((kind) => kind === 'approval' || kind === 'signature')).toEqual([
      'approval',
      'signature',
    ]);
  });
});

describe('settle over the database', () => {
  it('settles once: a second outcome, of either kind, writes nothing', async () => {
    const world = await swapRouteWorld(database, privy);
    const store = storeOf(world);
    const id = await claimedSwap(world, 1);
    const settle = async (signature: string, end: { slot: bigint; failed?: boolean }) =>
      store.settle(world.user.id, id, await settlementOf(world, id, signature, end));
    await settle(strangerId(1), { slot: 11n });
    await settle(strangerId(1), { slot: 12n });
    await settle(strangerId(2), { slot: 13n, failed: true });
    expect(await storedSwapStatus(world, id)).toBe('finalized');
    const entry = await getLedgerEntry(world.db, world.user.id, strangerId(1));
    expect([entry?.status, entry?.finalizedSlot]).toEqual(['finalized', '11']);
    expect(await getLedgerEntry(world.db, world.user.id, strangerId(2))).toBeNull();
    const outcomes = (await swapAuditOf(world)).filter((row) => row.kind === 'outcome');
    expect(outcomes.map((row) => row.data)).toEqual([
      { status: 'finalized', slot: '11', code: null },
    ]);
  });

  it('records why a swap failed, and never settles one nobody submitted', async () => {
    const world = await swapRouteWorld(database, privy);
    const store = storeOf(world);
    const { proposalId: pending } = await plannedSwap(world);
    const id = await claimedSwap(world, 1);
    const fail = async (which: string) =>
      store.settle(
        world.user.id,
        which,
        await settlementOf(world, which, strangerId(1), { slot: 12n, failed: true }),
      );
    await fail(pending);
    expect(await storedSwapStatus(world, pending)).toBe('pending');
    expect(await getLedgerEntry(world.db, world.user.id, strangerId(1))).toBeNull();
    await fail(id);
    const found = await store.findProposal(world.user.id, id);
    expect([found?.status, found?.failureCode]).toEqual(['failed', 'transaction_failed']);
    const outcomes = (await swapAuditOf(world)).filter((row) => row.kind === 'outcome');
    expect(outcomes.map((row) => row.data)).toEqual([
      { status: 'failed', slot: '12', code: 'transaction_failed' },
    ]);
  });
});

describe('cancel over the database', () => {
  it('calls off only a pending swap, under its lock, and throws for one that isn’t the user’s', async () => {
    const world = await swapRouteWorld(database, privy);
    const store = storeOf(world);
    const { proposalId: off } = await plannedSwap(world);
    const sent = await claimedSwap(world, 1);
    const cancel = (id: string) => store.cancel(world.user.id, id);
    expect(await cancel(sent)).toEqual({ outcome: 'not_pending', status: 'submitted' });
    expect(await cancel(off)).toEqual({ outcome: 'cancelled' });
    expect(await cancel(off)).toEqual({ outcome: 'not_pending', status: 'cancelled' });
    await expect(cancel(randomUUID())).rejects.toMatchObject({ code: 'proposal_not_found' });
  });
});

describe('what is on its way, over the database', () => {
  it('counts a submitted swap until the chain is past its last block, and always without a height', async () => {
    const world = await swapRouteWorld(database, privy);
    const store = storeOf(world);
    await plannedSwap(world);
    expect(await store.actionInFlight(world.user.id, null)).toBe(false);
    await claimedSwap(world, 1);
    expect(await store.actionInFlight(world.user.id, null)).toBe(true);
    expect(await store.actionInFlight(world.user.id, 1_000_225n)).toBe(true);
    expect(await store.actionInFlight(world.user.id, 1_000_226n)).toBe(false);
  });

  it('keeps the place of a search between runs', async () => {
    const world = await swapRouteWorld(database, privy);
    const store = storeOf(world);
    const id = await claimedSwap(world, 1);
    expect(await store.searchOf(world.user.id, id)).toBeNull();
    const place = { upperSlot: 401_000_000n, examined: 20, before: strangerId(3) };
    await store.saveSearch(world.user.id, id, place);
    expect(await store.searchOf(world.user.id, id)).toEqual(place);
  });
});

describe('two submits of one swap, over the routes and the database', () => {
  it('refuses the second swap’s submit while the first is on its way', async () => {
    const world = await swapRouteWorld(database, privy);
    const waiting = await plannedSwap(world);
    const ready = await checkedAndSigned(world, waiting);
    await nextQuote(world);
    const first = await plannedSwap(world);
    const sent = await checkedAndSigned(world, first);
    await swapCallsOf(world).submit(first.proposalId, sent.signed);
    expect(await swapCallsOf(world).submit(waiting.proposalId, ready.signed)).toEqual([
      409,
      { error: 'action_in_flight' },
    ]);
    expect(world.jupiter.executed).toHaveLength(1);
    expect(await storedSwapStatus(world, waiting.proposalId)).toBe('pending');
    expect((await swapCallsOf(world).plan(swapBody(world)))[0]).toBe(409);
  });
});
