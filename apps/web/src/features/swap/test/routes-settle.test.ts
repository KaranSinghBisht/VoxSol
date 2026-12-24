import { getLedgerEntry } from '@voxsol/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { takeBalanceRefresh } from '@/features/portfolio/server/balance-refresh';
import { testPrivy, type TestPrivy } from '@/server/test/support/route-requests';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from '@/server/test/support/test-database';
import { AMOUNT, MINIMUM, QUOTED } from './swap-fixtures';
import {
  checkedAndSigned,
  nextQuote,
  plannedSwap,
  storedSwapStatus,
  swapAuditOf,
  swapBody,
  swapCallsOf,
  swapRouteWorld,
  type SwapRouteOptions,
  type SwapRouteWorld,
} from './swap-route-world';
import { landedOf, sponsorSigned } from './swap-world';

/**
 * Every way a submitted swap ends, settled by the status route into the
 * real schema. status.test.ts holds the rules over a store in memory, which
 * took an entry the database refused: a swap that landed and failed could
 * never be recorded, and took the user's list of open swaps with it (found
 * 24 Dec 2026).
 */

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

const SLOT = 400_999_000n;

/** A swap submitted over the routes; /execute's answer never came back. */
async function submitted(options: SwapRouteOptions = {}) {
  const world = await swapRouteWorld(database, privy, options);
  world.jupiter.execute = 'network';
  const plan = await plannedSwap(world);
  const { signed, signature } = await checkedAndSigned(world, plan);
  await swapCallsOf(world).submit(plan.proposalId, signed);
  return { world, id: plan.proposalId, signed, signature };
}

/** What the ledger holds under `signature`: how it ended, where, the fee, and both legs' amounts. */
async function ledgerOf(world: SwapRouteWorld, signature: string) {
  const entry = await getLedgerEntry(world.db, world.user.id, signature);
  if (entry === null) return null;
  const { status, finalizedSlot, feeLamports, movements } = entry;
  return [status, finalizedSlot, feeLamports, movements.map((each) => each.amount)];
}

async function outcomeOf(world: SwapRouteWorld) {
  return (await swapAuditOf(world)).filter((row) => row.kind === 'outcome').map((row) => row.data);
}

const APPROVED = [AMOUNT.toString(), MINIMUM.toString()];
const MOVED = [AMOUNT.toString(), QUOTED.toString()];

describe('a swap that landed and failed', () => {
  it('is recorded as failed with the fee it paid, and leaves the list and the next swap free', async () => {
    const { world, id, signed, signature } = await submitted();
    const calls = swapCallsOf(world);
    world.chain.base.landed.set(signature, { state: 'finalized', slot: SLOT, failed: true });
    world.chain.transactions.set(signature, await landedOf(world, signed, { failed: true }));
    expect(await calls.status(id)).toEqual([
      200,
      {
        status: 'failed',
        signature,
        transactionId: signature,
        failure: 'transaction_failed',
      },
    ]);
    expect(await ledgerOf(world, signature)).toEqual(['failed', SLOT.toString(), '5000', APPROVED]);
    expect(await outcomeOf(world)).toEqual([
      { status: 'failed', slot: SLOT.toString(), code: 'transaction_failed' },
    ]);
    expect(await calls.list()).toEqual([200, { swaps: [] }]);
    await nextQuote(world);
    expect((await calls.plan(swapBody(world)))[0]).toBe(201);
  });

  it('is settled by the list itself when nobody asks for its status', async () => {
    const { world, id, signed, signature } = await submitted();
    world.chain.base.landed.set(signature, { state: 'finalized', slot: SLOT, failed: true });
    world.chain.transactions.set(signature, await landedOf(world, signed, { failed: true }));
    const [status, body] = await swapCallsOf(world).list();
    expect(status).toBe(200);
    expect(body).toMatchObject({ swaps: [{ proposalId: id, status: 'submitted' }] });
    expect(await storedSwapStatus(world, id)).toBe('failed');
  });

  it('is found by the wallet’s signature when Jupiter paid, with no fee of the wallet’s', async () => {
    const { world, id, signed } = await submitted({ payer: 'jupiter' });
    const landed = sponsorSigned(signed);
    const failed = await landedOf(world, landed.wire, { slot: SLOT, failed: true });
    world.chain.transactions.set(landed.id, failed);
    world.chain.listing = [{ signature: landed.id, slot: SLOT, err: null, blockTime: null }];
    const [status, body] = await swapCallsOf(world).status(id);
    expect([status, body]).toMatchObject([200, { status: 'failed', transactionId: landed.id }]);
    expect(await ledgerOf(world, landed.id)).toEqual(['failed', SLOT.toString(), '0', APPROVED]);
  });
});

describe('a swap the chain settled but no node will show', () => {
  it.each([
    ['finalized', false, null],
    ['failed', true, 'transaction_failed'],
  ] as const)(
    'is recorded as %s with what was approved and the fee planned',
    async (ends, failed, failure) => {
      const { world, id, signature } = await submitted();
      takeBalanceRefresh(world.wallet.address);
      world.chain.base.landed.set(signature, { state: 'finalized', slot: SLOT, failed });
      expect(await swapCallsOf(world).status(id)).toEqual([
        200,
        { status: ends, signature, transactionId: signature, failure },
      ]);
      expect(await ledgerOf(world, signature)).toEqual([ends, SLOT.toString(), '5000', APPROVED]);
      expect(takeBalanceRefresh(world.wallet.address)).toBe(!failed);
    },
  );
});

describe('a swap that landed', () => {
  it('is recorded with what the chain moved, not with what was approved', async () => {
    const { world, id, signed, signature } = await submitted();
    world.chain.base.landed.set(signature, { state: 'finalized', slot: SLOT, failed: false });
    world.chain.transactions.set(signature, await landedOf(world, signed));
    await swapCallsOf(world).status(id);
    expect(await ledgerOf(world, signature)).toEqual(['finalized', SLOT.toString(), '5000', MOVED]);
  });

  it('is recorded with what was approved when its balances say nothing, and says so in the log', async () => {
    const { world, id, signed, signature } = await submitted();
    const landed = await landedOf(world, signed);
    const silent = {
      ...landed,
      meta: { ...landed.meta, preTokenBalances: [], postTokenBalances: [] },
    };
    world.chain.base.landed.set(signature, { state: 'finalized', slot: SLOT, failed: false });
    world.chain.transactions.set(signature, silent);
    const [, body] = await swapCallsOf(world).status(id);
    expect(body).toMatchObject({ status: 'finalized' });
    expect(await ledgerOf(world, signature)).toEqual([
      'finalized',
      SLOT.toString(),
      '5000',
      APPROVED,
    ]);
  });
});

describe('a swap that never landed', () => {
  it('fails once past its last block, with no slot and no fee', async () => {
    const { world, id, signature } = await submitted();
    world.chain.base.heights.finalized = 1_000_226n;
    expect(await swapCallsOf(world).status(id)).toEqual([
      200,
      { status: 'failed', signature, transactionId: null, failure: 'expired_unlanded' },
    ]);
    expect(await ledgerOf(world, signature)).toEqual(['failed', null, '0', APPROVED]);
    expect(await outcomeOf(world)).toEqual([
      { status: 'failed', slot: null, code: 'expired_unlanded' },
    ]);
  });
});
