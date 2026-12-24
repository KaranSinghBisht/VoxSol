import {
  claimProposal,
  createProposal,
  getLedgerEntry,
  getProposal,
  getUser,
  listSubmittedProposals,
  recordIssuedTransaction,
  recordLedgerEntry,
  setUserWallet,
  upsertUser,
} from '@voxsol/db';
import { getBase58Decoder, getBase64Encoder, getTransactionDecoder } from '@solana/kit';
import { TOKENS } from '@voxsol/intents/tokens';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ServerLog } from '@/observability/server-log';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from '@/server/test/support/test-database';
import { planSwap } from '@/features/swap/server/plan';
import { AMOUNT, QUOTED } from '@/features/swap/test/swap-fixtures';
import {
  landedOf,
  makeSwapWorld,
  signedBy,
  strangerId,
  swapRequest,
} from '@/features/swap/test/swap-world';
import { SETTLE_BUDGET_MS } from '../server/settle-sends';
import { settleSwaps } from '../server/settle-swaps';

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

const silent: ServerLog = () => undefined;

const leg = (direction: 'in' | 'out', mint: string, amount: bigint) => ({
  direction,
  mint,
  amount: amount.toString(),
  usdPrice: null,
  fiatValue: null,
});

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
  return { world, user, swap, signed, signature };
}

type Abandoned = Awaited<ReturnType<typeof abandoned>>;

/** The swap landed, `failed` or not, as `chain` sees it: another swap's chain stands for the one RPC. */
async function lands(each: Abandoned, failed = false, chain = each.world.chain): Promise<void> {
  const landed = await landedOf(each.world, each.signed, { failed });
  chain.base.landed.set(each.signature, { state: 'finalized', slot: landed.slot, failed });
  chain.transactions.set(each.signature, landed);
}

/** The job's run over `chain`, with what it logged. */
function runOver(chain: Abandoned['world']['chain'], elapsed: () => number = () => 0) {
  const log = vi.fn<ServerLog>();
  const run = settleSwaps(
    database.app,
    {},
    {
      list: (db, limit) => listSubmittedProposals(db, 'swap', limit),
      walletOf: async (db, id) => (await getUser(db, id))?.walletAddress ?? null,
      chain: () => chain,
      log,
      logInfo: silent,
      elapsed,
    },
  );
  return { run, log };
}

const statusOf = async ({ user, swap }: Abandoned) =>
  (await getProposal(database.app, user.id, swap.id))?.status;

describe('settleSwaps: the daily job settles a swap nobody followed', () => {
  it('finalizes it with its ledger entry read back from the landed transaction', async () => {
    const each = await abandoned();
    const { world, user, swap, signature } = each;
    await lands(each);
    expect(await runOver(world.chain).run).toBe(1);
    expect((await getProposal(database.app, user.id, swap.id))?.status).toBe('finalized');
    const entry = await getLedgerEntry(database.app, user.id, signature);
    expect(entry).toMatchObject({ kind: 'swap', status: 'finalized', feeLamports: '5000' });
    expect(entry?.movements.map((each) => [each.direction, each.amount])).toEqual([
      ['out', AMOUNT.toString()],
      ['in', QUOTED.toString()],
    ]);
  });

  it('records one that landed and failed, with its fee', async () => {
    const each = await abandoned();
    await lands(each, true);
    expect(await runOver(each.world.chain).run).toBe(1);
    expect(await statusOf(each)).toBe('failed');
    const entry = await getLedgerEntry(database.app, each.user.id, each.signature);
    expect(entry).toMatchObject({ status: 'failed', feeLamports: '5000' });
    expect(entry?.finalizedSlot).not.toBeNull();
  });

  it('settles those behind one the database refuses, and still says the run failed', async () => {
    const stuck = await abandoned();
    const behind = await abandoned();
    const { chain } = behind.world;
    await lands(stuck, false, chain);
    await lands(behind);
    // The stuck one's place in the ledger is taken, under another signature.
    await recordLedgerEntry(database.app, stuck.user.id, {
      signature: strangerId(77),
      kind: 'swap',
      proposalId: stuck.swap.id,
      status: 'submitted',
      finalizedSlot: null,
      feeLamports: '5000',
      valuation: null,
      movements: [leg('out', TOKENS.USDC.mint, AMOUNT), leg('in', TOKENS.USDT.mint, QUOTED)],
    });
    const { run, log } = runOver(chain);
    await expect(run).rejects.toMatchObject({ name: 'DbError', code: 'conflict' });
    expect([await statusOf(stuck), await statusOf(behind)]).toEqual(['submitted', 'finalized']);
    expect(log).toHaveBeenCalledWith('jobs.settle_swaps_failed', { failed: 1, settled: 1 });
  });

  it('leaves one the RPC can’t read for the next run, and says how many', async () => {
    const each = await abandoned();
    each.world.chain.base.statusFails = true;
    const { run, log } = runOver(each.world.chain);
    await run;
    expect(await statusOf(each)).toBe('submitted');
    const line = log.mock.calls.find(([event]) => event === 'jobs.settle_swaps_unreadable');
    expect(line?.[1]?.unreadable).toBeGreaterThan(0);
  });

  it('starts no swap past its time budget', async () => {
    const each = await abandoned();
    await lands(each);
    let now = 0;
    const { run } = runOver(each.world.chain, () => {
      now += SETTLE_BUDGET_MS + 1;
      return now;
    });
    expect(await run).toBe(0);
    expect(await statusOf(each)).toBe('submitted');
  });
});
