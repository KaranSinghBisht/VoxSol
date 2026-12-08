import { claimProposal, createProposal, recordIssuedTransaction, type User } from '@voxsol/db';
import { TOKENS } from '@voxsol/intents/tokens';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { callsOf, planBody, routeWorld } from '@/features/send/test/route-world';
import { testPrivy, type TestPrivy } from '@/server/test/support/route-requests';
import {
  ageProposal,
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from '@/server/test/support/test-database';
import {
  checkedAndSigned,
  nextQuote,
  plannedSwap,
  storedSwapStatus,
  swapBody,
  swapCallsOf,
  swapRouteWorld,
} from './swap-route-world';
import { strangerId } from './swap-world';

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

/** A swap of the user's submitted, three minutes ago, with a claimed transaction that can land up to `lastValid`. */
async function swapClaimedUpTo(user: User, lastValid: string): Promise<void> {
  const swap = await createProposal(database.app, user.id, {
    source: 'app',
    intent: { type: 'swap', from: 'USDC', to: 'USDT', amount: { value: '1', unit: 'token' } },
    language: 'en',
    previewText: 'You give 1 USDC.',
    previewSpeech: null,
    bounds: {
      kind: 'swap',
      inputMint: TOKENS.USDC.mint,
      inputAmount: '1000000',
      outputMint: TOKENS.USDT.mint,
      minOutputAmount: '990000',
      maxFeeLamports: '1000000',
    },
    unsignedTransaction: 'AQID',
    rebuild: null,
  });
  const issued = {
    messageHash: 'ef'.repeat(32),
    lastValidBlockHeight: lastValid,
    networkFee: '0',
    accountDeposit: '0',
    orderRequestId: 'req-lapsed',
    minOutputAmount: '990000',
  };
  await recordIssuedTransaction(database.app, user.id, swap.id, issued);
  await database.app.begin((tx) =>
    claimProposal(tx, user.id, swap.id, strangerId(9), {
      messageHash: issued.messageHash,
      lastValidBlockHeight: lastValid,
    }),
  );
  await ageProposal(database, swap.id, 3);
}

describe('one action in flight, until the finalized chain is past its bound', () => {
  it('a swap still inside its bound blocks a new swap; past it and two minutes after its claim, it no longer does', async () => {
    const world = await swapRouteWorld(database, privy, { payer: 'jupiter' });
    world.jupiter.execute = 'network';
    const first = await plannedSwap(world);
    const { signed } = await checkedAndSigned(world, first);
    await swapCallsOf(world).submit(first.proposalId, signed);
    await nextQuote(world);
    expect(await swapCallsOf(world).plan(swapBody(world))).toEqual([
      409,
      { error: 'action_in_flight' },
    ]);
    // Past its bound, and its search stuck on a transaction the node can't serve.
    world.chain.base.heights.finalized = 1_000_300n;
    world.chain.listing = [
      { signature: strangerId(1), slot: 400_999_000n, err: null, blockTime: null },
    ];
    // Claimed moments ago: the height alone doesn't free it.
    expect(await swapCallsOf(world).plan(swapBody(world))).toEqual([
      409,
      { error: 'action_in_flight' },
    ]);
    await ageProposal(database, first.proposalId, 3);
    const [status] = await swapCallsOf(world).plan(swapBody(world));
    expect(status).toBe(201);
    expect(await storedSwapStatus(world, first.proposalId)).toBe('submitted');
  });

  it('a swap past its bound never blocks a new send; one inside its bound does', async () => {
    const lapsed = await routeWorld(database, privy);
    // The send world's finalized height is 999,968: a bound of 999,000 is behind it.
    await swapClaimedUpTo(lapsed.user, '999000');
    const [planned] = await callsOf(lapsed).plan(planBody(lapsed));
    expect(planned).toBe(201);
    const live = await routeWorld(database, privy);
    await swapClaimedUpTo(live.user, '1000150');
    expect(await callsOf(live).plan(planBody(live))).toEqual([409, { error: 'send_in_flight' }]);
  });
});
