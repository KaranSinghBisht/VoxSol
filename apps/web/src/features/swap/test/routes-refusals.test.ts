import { randomUUID } from 'node:crypto';
import {
  claimProposal,
  createProposal,
  listLedger,
  recordIssuedTransaction,
  type User,
} from '@voxsol/db';
import { TOKENS } from '@voxsol/intents/tokens';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { throwawayWallet } from '@/features/send/test/chain-fixtures';
import { addContact, ageProposal } from '@/features/send/test/route-world';
import { newPrivyUserId, testPrivy, type TestPrivy } from '@/server/test/support/route-requests';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from '@/server/test/support/test-database';
import { onboardedUser } from '@/server/test/support/test-wallet';
import { OpenSwapsResponse } from '../contract';
import { MAX_ISSUED_PER_SWAP } from '../server/requote';
import { MINIMUM, PROMISED, swapWire } from './swap-fixtures';
import {
  checkedAndSigned,
  nextQuote,
  parseStatus,
  plannedSwap,
  proposalCount,
  storedSwapStatus,
  swapAuditOf,
  swapBody,
  swapCallsOf,
  swapRouteWorld,
  type SwapRouteWorld,
} from './swap-route-world';
import { signedBy } from './swap-world';

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

async function submitted(world: SwapRouteWorld) {
  const plan = await plannedSwap(world);
  const { signed, signature } = await checkedAndSigned(world, plan);
  const [status] = await swapCallsOf(world).submit(plan.proposalId, signed);
  if (status !== 200) throw new Error(`submit answered ${String(status)}`);
  return { plan, signed, signature };
}

/** A send of the user's, submitted and unsettled, stored as the send routes would. */
async function sendInFlight(user: User): Promise<void> {
  const mom = (await throwawayWallet()).address;
  const book = await addContact(database.app, user, 'Mom', mom);
  const contact = book.contacts.find((each) => each.name === 'Mom');
  if (contact === undefined) throw new Error('setup');
  const send = await createProposal(database.app, user.id, {
    source: 'app',
    intent: { type: 'send', contact: 'Mom', token: 'USDC', amount: { value: '1', unit: 'token' } },
    language: 'en',
    previewText: 'You send 1 USDC to Mom.',
    previewSpeech: null,
    bounds: {
      kind: 'send',
      inputMint: TOKENS.USDC.mint,
      inputAmount: '1000000',
      contactId: contact.id,
      maxFeeLamports: '1000000',
    },
    unsignedTransaction: 'AQID',
    rebuild: null,
  });
  const issued = {
    messageHash: 'cd'.repeat(32),
    lastValidBlockHeight: '1000150',
    networkFee: '5000',
    accountDeposit: '0',
  };
  await recordIssuedTransaction(database.app, user.id, send.id, issued);
  await database.app.begin((tx) =>
    claimProposal(tx, user.id, send.id, '5'.repeat(88), {
      messageHash: issued.messageHash,
      lastValidBlockHeight: issued.lastValidBlockHeight,
    }),
  );
}

describe('the swap routes refuse a request without a token, and another user’s proposal', () => {
  it('answers 401 on every route without a token', async () => {
    const world = await swapRouteWorld(database, privy);
    const anonymous = swapCallsOf(world, null);
    const id = randomUUID();
    const unauthorized = [401, { error: 'unauthorized' }];
    expect(await anonymous.plan(swapBody(world))).toEqual(unauthorized);
    expect(await anonymous.list()).toEqual(unauthorized);
    expect(await anonymous.requote(id)).toEqual(unauthorized);
    expect(await anonymous.submit(id, 'AQID')).toEqual(unauthorized);
    expect(await anonymous.status(id)).toEqual(unauthorized);
    expect(await anonymous.cancel(id)).toEqual(unauthorized);
    expect(world.jupiter.requestIds).toEqual([]);
  });

  it('reads another user’s proposal as not found on every route', async () => {
    const world = await swapRouteWorld(database, privy);
    const plan = await plannedSwap(world);
    const { signed } = await checkedAndSigned(world, plan);
    const otherId = newPrivyUserId();
    await onboardedUser(database.app, otherId, (await throwawayWallet()).address);
    const calls = swapCallsOf(world, await privy.tokenFor(otherId));
    const notFound = [404, { error: 'proposal_not_found' }];
    expect(await calls.status(plan.proposalId)).toEqual(notFound);
    expect(await calls.requote(plan.proposalId)).toEqual(notFound);
    expect(await calls.cancel(plan.proposalId)).toEqual(notFound);
    expect(await calls.submit(plan.proposalId, signed)).toEqual(notFound);
    const [, list] = await calls.list();
    expect(OpenSwapsResponse.parse(list).swaps).toEqual([]);
    expect(await storedSwapStatus(world, plan.proposalId)).toBe('pending');
    expect(world.jupiter.executed).toEqual([]);
  });
});

describe('POST /api/swaps refuses, and stores nothing', () => {
  it('over the cap, with the value', async () => {
    const world = await swapRouteWorld(database, privy);
    const choice = { from: 'USDC', to: 'USDT', amount: { value: '120', unit: 'token' } } as const;
    expect(await swapCallsOf(world).plan(swapBody(world, choice))).toEqual([
      422,
      { error: 'over_cap', valueInr: '10800.00' },
    ]);
    expect(await proposalCount(world)).toBe(0);
  });

  it('under the SOL reserve, with the most that can go', async () => {
    const world = await swapRouteWorld(database, privy, { walletSol: 12_000_000n });
    const choice = { from: 'SOL', to: 'USDC', amount: { value: '0.01', unit: 'token' } } as const;
    expect(await swapCallsOf(world).plan(swapBody(world, choice))).toEqual([
      422,
      { error: 'sol_reserve', maxSol: '0.007' },
    ]);
    expect(world.jupiter.requestIds).toEqual([]);
  });

  it('a wallet screening lists, and screening that can’t say', async () => {
    const world = await swapRouteWorld(database, privy);
    world.listed = new Set([world.wallet.address]);
    expect(await swapCallsOf(world).plan(swapBody(world))).toEqual([
      422,
      { error: 'own_wallet_blocked' },
    ]);
    world.listed = null;
    expect(await swapCallsOf(world).plan(swapBody(world))).toEqual([
      502,
      { error: 'screening_unavailable' },
    ]);
    expect(await proposalCount(world)).toBe(0);
    expect(world.jupiter.requestIds).toEqual([]);
  });

  it('an order kind VoxSol refuses', async () => {
    const world = await swapRouteWorld(database, privy, { router: 'dflow' });
    expect(await swapCallsOf(world).plan(swapBody(world))).toEqual([
      422,
      { error: 'order_unsupported' },
    ]);
    expect(await proposalCount(world)).toBe(0);
  });

  it('while a swap of the user’s is on its way', async () => {
    const world = await swapRouteWorld(database, privy);
    await submitted(world);
    expect(await swapCallsOf(world).plan(swapBody(world))).toEqual([
      409,
      { error: 'action_in_flight' },
    ]);
    expect(await proposalCount(world)).toBe(1);
  });

  it('when another swap of the user’s is claimed while the plan runs: checked again under the lock', async () => {
    const world = await swapRouteWorld(database, privy);
    const first = await plannedSwap(world);
    const { signed } = await checkedAndSigned(world, first);
    const before = await proposalCount(world);
    world.whilePlanning = async () => {
      world.whilePlanning = undefined;
      await swapCallsOf(world).submit(first.proposalId, signed);
    };
    await nextQuote(world);
    expect(await swapCallsOf(world).plan(swapBody(world))).toEqual([
      409,
      { error: 'action_in_flight' },
    ]);
    expect(await storedSwapStatus(world, first.proposalId)).toBe('submitted');
    expect(await proposalCount(world)).toBe(before);
  });

  it('while a send of the user’s is on its way', async () => {
    const world = await swapRouteWorld(database, privy);
    await sendInFlight(world.user);
    expect(await swapCallsOf(world).plan(swapBody(world))).toEqual([
      409,
      { error: 'action_in_flight' },
    ]);
    expect(world.jupiter.requestIds).toEqual([]);
  });
});

describe('POST /api/swaps/{id}/submit', () => {
  it('gives one claim and one /execute to two submits of one proposal at once', async () => {
    const world = await swapRouteWorld(database, privy);
    const plan = await plannedSwap(world);
    const { signed } = await checkedAndSigned(world, plan);
    const calls = swapCallsOf(world);
    const answers = await Promise.all([
      calls.submit(plan.proposalId, signed),
      calls.submit(plan.proposalId, signed),
    ]);
    expect(answers.map(([status]) => status)).toEqual([200, 200]);
    expect(world.jupiter.executed).toHaveLength(1);
    const audit = await swapAuditOf(world);
    expect(audit.filter((row) => row.kind === 'approval')).toHaveLength(1);
    expect(audit.filter((row) => row.kind === 'signature')).toHaveLength(1);
  });

  it('refuses a transaction it never issued, and hands nothing over', async () => {
    const world = await swapRouteWorld(database, privy);
    const plan = await plannedSwap(world);
    const never = await swapWire({
      ...world.shape,
      blockhash: '11111111111111111111111111111112' as never,
    });
    const signed = await signedBy(world, never);
    expect(await swapCallsOf(world).submit(plan.proposalId, signed)).toEqual([
      422,
      { error: 'transaction_mismatch' },
    ]);
    expect(world.jupiter.executed).toEqual([]);
    expect(await storedSwapStatus(world, plan.proposalId)).toBe('pending');
  });

  it('refuses a transaction the wallet didn’t sign, or whose signature doesn’t verify', async () => {
    const world = await swapRouteWorld(database, privy);
    const plan = await plannedSwap(world);
    const calls = swapCallsOf(world);
    const invalid = [422, { error: 'signature_invalid' }];
    expect(await calls.submit(plan.proposalId, plan.transaction)).toEqual(invalid);
    const { signed } = await checkedAndSigned(world, plan);
    const forged = Uint8Array.from(Buffer.from(signed, 'base64'));
    forged[1] = (forged[1] ?? 0) ^ 0xff;
    expect(await calls.submit(plan.proposalId, Buffer.from(forged).toString('base64'))).toEqual(
      invalid,
    );
    expect(world.jupiter.executed).toEqual([]);
  });

  it('refuses a transaction whose life has run short', async () => {
    const world = await swapRouteWorld(database, privy);
    const plan = await plannedSwap(world);
    const { signed } = await checkedAndSigned(world, plan);
    world.chain.base.heights.confirmed = 1_000_145n;
    expect(await swapCallsOf(world).submit(plan.proposalId, signed)).toEqual([
      409,
      { error: 'blockhash_expired' },
    ]);
    expect(world.jupiter.executed).toEqual([]);
  });

  it('refuses when Jupiter’s own last valid height is already inside the margin', async () => {
    const world = await swapRouteWorld(database, privy);
    const [order] = world.jupiter.orders;
    if (order === undefined) throw new Error('setup');
    world.jupiter.orders = [{ ...order, lastValidBlockHeight: 1_000_100n }];
    const plan = await plannedSwap(world);
    expect(plan.lastValidBlockHeight).toBe('1000225');
    const { signed } = await checkedAndSigned(world, plan);
    world.chain.base.heights.confirmed = 1_000_090n;
    expect(await swapCallsOf(world).submit(plan.proposalId, signed)).toEqual([
      409,
      { error: 'blockhash_expired' },
    ]);
    expect(world.jupiter.executed).toEqual([]);
  });

  it('refuses when Jupiter’s stated height is above the server’s own bound', async () => {
    const world = await swapRouteWorld(database, privy);
    const [order] = world.jupiter.orders;
    if (order === undefined) throw new Error('setup');
    world.jupiter.orders = [{ ...order, lastValidBlockHeight: 1_000_400n }];
    const plan = await plannedSwap(world);
    expect(plan.lastValidBlockHeight).toBe('1000400');
    const { signed } = await checkedAndSigned(world, plan);
    world.chain.base.heights.confirmed = 1_000_320n;
    expect(await swapCallsOf(world).submit(plan.proposalId, signed)).toEqual([
      409,
      { error: 'blockhash_expired' },
    ]);
    expect(world.jupiter.executed).toEqual([]);
  });

  it('refuses when the chain height moves while the finalized height is read', async () => {
    const world = await swapRouteWorld(database, privy);
    const plan = await plannedSwap(world);
    const { signed } = await checkedAndSigned(world, plan);
    const read = world.chain.finalizedPoint.bind(world.chain);
    world.chain.finalizedPoint = () => {
      world.chain.base.heights.confirmed = 1_000_145n;
      return read();
    };
    expect(await swapCallsOf(world).submit(plan.proposalId, signed)).toEqual([
      409,
      { error: 'blockhash_expired' },
    ]);
    expect(world.jupiter.executed).toEqual([]);
  });

  it('refuses an approved minimum outside the fresh floor, and claims nothing', async () => {
    const world = await swapRouteWorld(database, privy);
    const plan = await plannedSwap(world);
    const { signed } = await checkedAndSigned(world, plan);
    const calls = swapCallsOf(world);
    expect(await calls.submit(plan.proposalId, signed, (PROMISED - 1n).toString())).toEqual([
      422,
      { error: 'check_refused' },
    ]);
    expect(await calls.submit(plan.proposalId, signed, (MINIMUM + 1n).toString())).toEqual([
      422,
      { error: 'check_refused' },
    ]);
    expect(world.jupiter.executed).toEqual([]);
    expect(await storedSwapStatus(world, plan.proposalId)).toBe('pending');
  });

  it('refuses a proposal past its 10 minutes, by the database’s clock', async () => {
    const world = await swapRouteWorld(database, privy);
    const plan = await plannedSwap(world);
    const { signed } = await checkedAndSigned(world, plan);
    await ageProposal(database, plan.proposalId, 11);
    const calls = swapCallsOf(world);
    expect(await calls.submit(plan.proposalId, signed)).toEqual([409, { error: 'expired' }]);
    expect(await calls.requote(plan.proposalId)).toEqual([409, { error: 'expired' }]);
    expect(world.jupiter.executed).toEqual([]);
  });
});

describe('POST /api/swaps/{id}/transaction and /cancel', () => {
  it(`stops at ${String(MAX_ISSUED_PER_SWAP)} quotes: the next is reissue_limit`, async () => {
    const world = await swapRouteWorld(database, privy);
    const plan = await plannedSwap(world);
    const calls = swapCallsOf(world);
    for (let n = 1; n < MAX_ISSUED_PER_SWAP; n += 1) {
      await nextQuote(world);
      const [status] = await calls.requote(plan.proposalId);
      expect(status).toBe(200);
    }
    await nextQuote(world);
    expect(await calls.requote(plan.proposalId)).toEqual([409, { error: 'reissue_limit' }]);
  });

  it('refuses to cancel a swap already submitted', async () => {
    const world = await swapRouteWorld(database, privy);
    const { plan } = await submitted(world);
    expect(await swapCallsOf(world).cancel(plan.proposalId)).toEqual([
      409,
      { error: 'not_pending' },
    ]);
    expect(await storedSwapStatus(world, plan.proposalId)).toBe('submitted');
  });
});

describe('whatever /execute answers, only the chain settles the swap', () => {
  it.each([
    ['landed', { status: 200, body: { status: 'Success', code: 0, signature: null, slot: '1' } }],
    ['failed', { status: 200, body: { status: 'Failed', code: -1005 } }],
    ['unknown', { status: 200, body: { status: 'Failed', code: -1000 } }],
    ['an outage', { status: 503, body: {} }],
  ])('after %s, the swap stays submitted until the chain decides', async (_name, answer) => {
    const world = await swapRouteWorld(database, privy);
    world.jupiter.execute = answer;
    const { plan, signature } = await submitted(world);
    const [, status] = await swapCallsOf(world).status(plan.proposalId);
    expect(parseStatus(status)).toMatchObject({ status: 'submitted', signature });
    expect(await listLedger(world.db, world.user.id, { limit: 10 })).toEqual([]);
  });

  it('after a lost answer, status calls never say failed without proof', async () => {
    const world = await swapRouteWorld(database, privy, { payer: 'jupiter' });
    world.jupiter.execute = 'network';
    const { plan } = await submitted(world);
    const calls = swapCallsOf(world);
    for (let read = 0; read < 3; read += 1) {
      const [, body] = await calls.status(plan.proposalId);
      expect(parseStatus(body).status).toBe('submitted');
    }
    world.chain.base.heights.finalized = 1_000_400n;
    world.chain.listingFails = true;
    expect(await calls.status(plan.proposalId)).toEqual([502, { error: 'chain_unavailable' }]);
    world.chain.listingFails = false;
    expect(await storedSwapStatus(world, plan.proposalId)).toBe('submitted');
    // A listed transaction the node can't serve stops the search there: no proof either.
    world.chain.listing = Array.from({ length: 50 }, (_, n) => ({
      signature: `${'H'.repeat(80)}${String(n).padStart(7, '0')}`,
      slot: 400_999_000n,
      err: null,
      blockTime: null,
    }));
    const [, unproven] = await calls.status(plan.proposalId);
    expect(parseStatus(unproven).status).toBe('submitted');
    world.chain.listing = [];
    const [, proven] = await calls.status(plan.proposalId);
    expect(parseStatus(proven)).toMatchObject({ status: 'failed', failure: 'expired_unlanded' });
    const [entry] = await listLedger(world.db, world.user.id, { limit: 10 });
    expect(entry).toMatchObject({ status: 'failed', feeLamports: '0' });
  });
});
