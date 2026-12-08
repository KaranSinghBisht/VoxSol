import {
  claimProposal,
  createProposal,
  getLedgerEntry,
  getProposal,
  listSubmittedProposals,
  recordIssuedTransaction,
  setUserWallet,
  upsertUser,
} from '@voxsol/db';
import { getBase58Decoder, getBase64Encoder, getTransactionDecoder } from '@solana/kit';
import { TOKENS } from '@voxsol/intents/tokens';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServerLog } from '@/observability/server-log';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from '@/server/test/support/test-database';
import { planSwap } from '@/features/swap/server/plan';
import { AMOUNT, QUOTED } from '@/features/swap/test/swap-fixtures';
import { landedOf, makeSwapWorld, signedBy, swapRequest } from '@/features/swap/test/swap-world';
import { settleSwaps } from '../server/settle-swaps';

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

const silent: ServerLog = () => undefined;

/**
 * A swap its user approved and then closed the app on: planned in the
 * swap world (its fakes of Jupiter and the chain), then stored, issued and
 * claimed in the real database exactly as the routes would, and landed.
 */
async function abandoned() {
  const world = await makeSwapWorld();
  const plan = await planSwap(world.user, swapRequest(world), world.deps);
  if (!plan.ok) throw new Error(plan.body.error);
  const [draft] = [...world.store.proposals.values()];
  const issued = world.store.issued.get(plan.value.proposalId)?.[0];
  if (draft === undefined || issued === undefined) throw new Error('setup');
  const user = await upsertUser(database.app, `did:privy:${world.wallet.address.slice(0, 20)}`);
  await setUserWallet(database.app, user.id, world.wallet.address);
  const swap = await createProposal(database.app, user.id, {
    source: 'app',
    intent: swapRequest(world).intent,
    language: 'en',
    previewText: 'You give 10 USDC.',
    previewSpeech: null,
    bounds: {
      kind: 'swap',
      inputMint: TOKENS.USDC.mint,
      inputAmount: AMOUNT.toString(),
      outputMint: TOKENS.USDT.mint,
      minOutputAmount: issued.minOutput.toString(),
      maxFeeLamports: '1000000',
    },
    unsignedTransaction: plan.value.transaction,
    rebuild: {
      v: 1,
      computeUnitPrice: '0',
      usdPrices: { SOL: '80', USDC: '1', USDT: '1' },
      inrPerUsd: '90',
    },
  });
  const row = {
    messageHash: issued.messageHash,
    lastValidBlockHeight: issued.lastValidBlockHeight.toString(),
    networkFee: '5000',
    accountDeposit: '0',
    orderRequestId: issued.orderRequestId,
    minOutputAmount: issued.minOutput.toString(),
  };
  await recordIssuedTransaction(database.app, user.id, swap.id, row);
  const signed = await signedBy(world, plan.value.transaction);
  return { world, user, swap, row, signed };
}

describe('settleSwaps: the daily job settles a swap nobody followed', () => {
  it('finalizes it with its ledger entry read back from the landed transaction', async () => {
    const { world, user, swap, row, signed } = await abandoned();
    const landed = await landedOf(world, signed);
    const decoded = getTransactionDecoder().decode(getBase64Encoder().encode(signed));
    const bytes = decoded.signatures[world.wallet.address];
    if (!bytes) throw new Error('unsigned');
    const signature = getBase58Decoder().decode(bytes);
    await database.app.begin((tx) =>
      claimProposal(tx, user.id, swap.id, signature, {
        messageHash: row.messageHash,
        lastValidBlockHeight: row.lastValidBlockHeight,
      }),
    );
    world.chain.base.landed.set(signature, {
      state: 'finalized',
      slot: landed.slot,
      failed: false,
    });
    world.chain.transactions.set(signature, landed);
    const settled = await settleSwaps(
      database.app,
      {},
      {
        list: (db, limit) => listSubmittedProposals(db, 'swap', limit),
        walletOf: () => Promise.resolve(world.wallet.address),
        chain: () => world.chain,
        log: silent,
        logInfo: silent,
        elapsed: () => 0,
      },
    );
    expect(settled).toBe(1);
    expect((await getProposal(database.app, user.id, swap.id))?.status).toBe('finalized');
    const entry = await getLedgerEntry(database.app, user.id, signature);
    expect(entry).toMatchObject({ kind: 'swap', status: 'finalized', feeLamports: '5000' });
    expect(entry?.movements.map((each) => [each.direction, each.amount])).toEqual([
      ['out', AMOUNT.toString()],
      ['in', QUOTED.toString()],
    ]);
  });
});
