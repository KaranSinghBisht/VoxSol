import { getBase58Decoder, getBase64Encoder, getTransactionDecoder } from '@solana/kit';
import { TOKENS } from '@voxsol/intents/tokens';
import { describe, expect, it, vi } from 'vitest';
import { takeBalanceRefresh } from '@/features/portfolio/server/balance-refresh';
import { listOpenSwaps } from '../server/open-swaps';
import { planSwap } from '../server/plan';
import { swapStatus } from '../server/status';
import { submitSwap } from '../server/submit';
import { AMOUNT, MINIMUM, PROMISED, QUOTED } from './swap-fixtures';
import {
  NOW,
  strangersInto,
  landedOf,
  makeSwapWorld,
  signedBy,
  strangerId,
  swapRequest,
  type SwapWorld,
  type SwapWorldOptions,
} from './swap-world';

/** A swap planned, signed and submitted; /execute's answer never came back. */
async function submitted(options: SwapWorldOptions = {}) {
  const world = await makeSwapWorld(options);
  const plan = await planSwap(world.user, swapRequest(world), world.deps);
  if (!plan.ok) throw new Error(plan.body.error);
  const signed = await signedBy(world, plan.value.transaction);
  world.jupiter.execute = 'network';
  await submitSwap(
    world.user,
    plan.value.proposalId,
    { transaction: signed, minOutputAmount: PROMISED.toString() },
    world.deps,
  );
  return { world, id: plan.value.proposalId, signed };
}

function signatureAt(wire: string, slot: number): string {
  const transaction = getTransactionDecoder().decode(getBase64Encoder().encode(wire));
  const bytes = Object.values(transaction.signatures)[slot];
  return bytes ? getBase58Decoder().decode(bytes) : '';
}

function lands(world: SwapWorld, id: string, transaction: Awaited<ReturnType<typeof landedOf>>) {
  world.chain.transactions.set(id, transaction);
  world.chain.listing = [
    { signature: id, slot: transaction.slot, err: null, blockTime: 1_796_700_000n },
  ];
}

/** The wire as it landed: the gas sponsor's slot (the first) filled, as Jupiter's sponsor signs it. */
function withSponsorSignature(wire: string): string {
  const bytes = Uint8Array.from(getBase64Encoder().encode(wire));
  bytes.fill(7, 1, 65);
  return Buffer.from(bytes).toString('base64');
}

/** The order's transaction as Jupiter issued it: no wallet signature, so a stranger's stand-in. */
function swapWireOf(world: SwapWorld): string {
  const [order] = world.jupiter.orders;
  if (order === undefined) throw new Error('no order');
  return order.wire;
}

const status = (world: SwapWorld, id: string) => swapStatus(world.user, id, world.deps);

describe('swapStatus settles a submitted swap only on the chain’s word', () => {
  it('finalizes a swap the wallet paid for, with both legs and the fee read back', async () => {
    const { world, id, signed } = await submitted();
    const txId = signatureAt(signed, 0);
    world.chain.base.landed.set(txId, { state: 'finalized', slot: 400_999_000n, failed: false });
    world.chain.transactions.set(txId, await landedOf(world, signed));
    const result = await status(world, id);
    expect(result.ok && result.value).toEqual({
      status: 'finalized',
      signature: txId,
      transactionId: txId,
      failure: null,
    });
    expect(world.store.ledger).toEqual([
      {
        signature: txId,
        kind: 'swap',
        proposalId: id,
        status: 'finalized',
        finalizedSlot: '400999000',
        feeLamports: '5000',
        valuation: { currency: 'INR', usdRate: '90' },
        movements: [
          {
            direction: 'out',
            mint: TOKENS.USDC.mint,
            amount: AMOUNT.toString(),
            usdPrice: '1',
            fiatValue: '900.00',
          },
          {
            direction: 'in',
            mint: TOKENS.USDT.mint,
            amount: QUOTED.toString(),
            usdPrice: '1',
            fiatValue: '899.10',
          },
        ],
      },
    ]);
    expect(world.store.audit.at(-1)).toMatchObject({
      kind: 'outcome',
      data: { status: 'finalized' },
    });
    const wallet = world.user.wallet;
    if (wallet === null) throw new Error('fixture has no wallet');
    expect(takeBalanceRefresh(wallet)).toBe(true);
    // Settled once: a second read writes nothing more.
    await status(world, id);
    expect(world.store.ledger).toHaveLength(1);
  });

  it('finds a gasless swap among the wallet’s transactions by the wallet’s own signature', async () => {
    const { world, id, signed } = await submitted({ payer: 'jupiter' });
    const sponsorSigned = withSponsorSignature(signed);
    const txId = signatureAt(sponsorSigned, 0);
    lands(world, txId, await landedOf(world, sponsorSigned));
    const result = await status(world, id);
    expect(result.ok && result.value.status).toBe('finalized');
    expect(world.store.ledger[0]).toMatchObject({ signature: txId, feeLamports: '0' });
  });

  it('records a swap that landed and failed, with the fee it paid and the approved legs', async () => {
    const { world, id, signed } = await submitted();
    const txId = signatureAt(signed, 0);
    world.chain.base.landed.set(txId, { state: 'finalized', slot: 400_999_000n, failed: true });
    world.chain.transactions.set(txId, await landedOf(world, signed, { failed: true }));
    const result = await status(world, id);
    expect(result.ok && result.value).toMatchObject({
      status: 'failed',
      failure: 'transaction_failed',
    });
    expect(world.store.ledger[0]).toMatchObject({
      status: 'failed',
      finalizedSlot: '400999000',
      feeLamports: '5000',
    });
    expect(world.store.ledger[0]?.movements[1]?.amount).toBe(MINIMUM.toString());
  });

  it('keeps it submitted until the finalized height passes the claimed transaction’s bound', async () => {
    const { world, id } = await submitted({ payer: 'jupiter' });
    expect((await status(world, id)).ok).toBe(true);
    expect(world.store.proposals.get(id)?.status).toBe('submitted');
  });

  it('fails it with nothing paid once past the bound and absent from a complete history', async () => {
    const { world, id } = await submitted({ payer: 'jupiter' });
    world.chain.base.heights.finalized = 1_000_300n;
    const result = await status(world, id);
    expect(result.ok && result.value).toMatchObject({
      status: 'failed',
      failure: 'expired_unlanded',
    });
    expect(world.store.ledger[0]).toMatchObject({
      status: 'failed',
      feeLamports: '0',
      finalizedSlot: null,
    });
  });

  it('decides nothing when the history can’t be read, or a status came from a node behind', async () => {
    const { world, id } = await submitted({ payer: 'jupiter' });
    world.chain.base.heights.finalized = 1_000_300n;
    world.chain.listingFails = true;
    expect(await status(world, id)).toEqual({ ok: false, body: { error: 'chain_unavailable' } });
    expect(world.store.proposals.get(id)?.status).toBe('submitted');
    const own = await submitted();
    own.world.chain.base.heights.finalized = 1_000_300n;
    own.world.chain.base.statusBehind = 10n;
    expect(await status(own.world, own.id)).toEqual({
      ok: false,
      body: { error: 'chain_unavailable' },
    });
    expect(own.world.store.ledger).toEqual([]);
  });

  it('keeps it submitted when the history is too long to search', async () => {
    const { world, id } = await submitted({ payer: 'jupiter' });
    world.chain.base.heights.finalized = 1_000_300n;
    world.chain.listing = Array.from({ length: 50 }, (_, n) => ({
      signature: `${'H'.repeat(80)}${String(n).padStart(7, '0')}`,
      slot: 400_999_000n,
      err: null,
      blockTime: 1_796_700_000n,
    }));
    expect((await status(world, id)).ok).toBe(true);
    expect(world.store.proposals.get(id)?.status).toBe('submitted');
  });

  it('settles a swap the wallet paid for by its status alone: strangers’ transfers change nothing', async () => {
    const { world, id, signed } = await submitted();
    await strangersInto(world, swapWireOf(world), 21, { slot: 401_000_100n, blockTime: null });
    let reads = 0;
    world.chain.finalizedTransaction = (signature) => {
      reads += 1;
      return Promise.resolve(world.chain.transactions.get(signature) ?? null);
    };
    world.chain.base.heights.finalized = 1_000_300n;
    const result = await status(world, id);
    expect(result.ok && result.value).toMatchObject({
      status: 'failed',
      failure: 'expired_unlanded',
    });
    expect(reads).toBe(0);
    expect(signed.length).toBeGreaterThan(0);
  });

  it('reads a crowded window to its end across runs, and never what lies outside it', async () => {
    const { world, id } = await submitted({ payer: 'jupiter' });
    const wire = swapWireOf(world);
    // Newest first: after the bound passed, then 21 inside the window, then before the plan.
    await strangersInto(world, wire, 5, { slot: 401_000_900n, blockTime: null });
    await strangersInto(world, wire, 21, { slot: 401_000_100n, blockTime: null, from: 5 });
    const old = BigInt(Math.floor(NOW / 1000)) - 1_000n;
    await strangersInto(world, wire, 5, { slot: 400_000_000n, blockTime: old, from: 26 });
    const read: string[] = [];
    world.chain.finalizedTransaction = (signature) => {
      read.push(signature);
      return Promise.resolve(world.chain.transactions.get(signature) ?? null);
    };
    world.chain.base.heights.finalized = 1_000_300n;
    const first = await status(world, id);
    expect(first.ok && first.value.status).toBe('submitted');
    // Past the five after the bound (the cursor kept at the oldest of them), 20 of the 21 read.
    expect(world.store.searches.get(id)).toEqual({
      upperSlot: 401_000_300n,
      examined: 20,
      before: world.chain.listing[4]?.signature,
    });
    world.chain.base.heights.finalized = 1_000_900n;
    const second = await status(world, id);
    expect(second.ok && second.value).toMatchObject({ failure: 'expired_unlanded' });
    expect(read).toHaveLength(21);
    expect(new Set(read).size).toBe(21);
    expect(world.logs.filter((line) => line.event === 'swap.search_continues')).toEqual([
      { event: 'swap.search_continues', fields: { examined: 20, stuck: false } },
    ]);
  });

  it('reads nothing at the slot its life had already ended by', async () => {
    const { world, id } = await submitted({ payer: 'jupiter' });
    world.chain.base.heights.finalized = 1_000_300n;
    const { slot } = await world.chain.finalizedPoint();
    await strangersInto(world, swapWireOf(world), 1, { slot, blockTime: null });
    const read = vi.fn(() => Promise.resolve(null));
    world.chain.finalizedTransaction = read;
    const result = await status(world, id);
    expect(result.ok && result.value).toMatchObject({ failure: 'expired_unlanded' });
    expect(read).not.toHaveBeenCalled();
  });

  it('never passes a transaction in the window it couldn’t read: it waits there', async () => {
    const { world, id } = await submitted({ payer: 'jupiter' });
    await strangersInto(world, swapWireOf(world), 1, { slot: 401_000_100n, blockTime: null });
    const [only] = world.chain.listing;
    const kept = world.chain.transactions.get(only?.signature ?? '');
    world.chain.transactions.clear();
    world.chain.base.heights.finalized = 1_000_300n;
    const first = await status(world, id);
    expect(first.ok && first.value.status).toBe('submitted');
    expect(world.store.searches.get(id)).toEqual({
      upperSlot: 401_000_300n,
      examined: 0,
      before: null,
    });
    expect(world.logs.at(-1)).toEqual({
      event: 'swap.search_continues',
      fields: { examined: 0, stuck: true },
    });
    if (kept === undefined || only === undefined) throw new Error('setup');
    world.chain.transactions.set(only.signature, kept);
    const second = await status(world, id);
    expect(second.ok && second.value).toMatchObject({ failure: 'expired_unlanded' });
  });

  it('lists past any number of later transactions across runs, never reading them', async () => {
    const { world, id, signed } = await submitted({ payer: 'jupiter' });
    // 10,500 after the bound passed: more than one run's ten pages of 1,000.
    world.chain.listing = Array.from({ length: 10_500 }, (_, n) => ({
      signature: `${'L'.repeat(80)}${String(n).padStart(8, '0')}`,
      slot: 401_000_900n,
      err: null,
      blockTime: null,
    }));
    const landed = withSponsorSignature(signed);
    const txId = signatureAt(landed, 0);
    world.chain.transactions.set(txId, await landedOf(world, landed));
    world.chain.listing.push({ signature: txId, slot: 401_000_050n, err: null, blockTime: null });
    const read: string[] = [];
    world.chain.finalizedTransaction = (signature) => {
      read.push(signature);
      return Promise.resolve(world.chain.transactions.get(signature) ?? null);
    };
    world.chain.base.heights.finalized = 1_000_300n;
    const first = await status(world, id);
    expect(first.ok && first.value.status).toBe('submitted');
    expect(world.store.searches.get(id)).toMatchObject({
      examined: 0,
      before: world.chain.listing[9_999]?.signature,
    });
    const second = await status(world, id);
    expect(second.ok && second.value).toMatchObject({ status: 'finalized', transactionId: txId });
    expect(read).toEqual([txId]);
  });

  it('finds a sponsor-paid swap that landed amid strangers’ transfers', async () => {
    const { world, id, signed } = await submitted({ payer: 'jupiter' });
    const landed = withSponsorSignature(signed);
    await strangersInto(world, swapWireOf(world), 25, { slot: 401_000_200n, blockTime: null });
    const txId = signatureAt(landed, 0);
    world.chain.transactions.set(txId, await landedOf(world, landed));
    world.chain.listing.push({ signature: txId, slot: 401_000_050n, err: null, blockTime: null });
    world.chain.base.heights.finalized = 1_000_300n;
    const result = await status(world, id);
    expect(result.ok && result.value).toMatchObject({ status: 'finalized', transactionId: txId });
  });

  it('reads past other versions around and between the window’s entries, never taking one for the swap', async () => {
    const { world, id, signed } = await submitted({ payer: 'jupiter' });
    const wire = swapWireOf(world);
    const at = { slot: 401_000_100n, blockTime: null };
    // Newest first: one after the bound, then inside the window version 1,
    // version 0, a crafted one, version 0 and legacy.
    await strangersInto(world, wire, 1, { slot: 401_000_900n, blockTime: null, version: 1n });
    await strangersInto(world, wire, 1, { ...at, from: 1, version: 1n });
    await strangersInto(world, wire, 1, { ...at, from: 2 });
    // Labelled version 1, carrying the wallet's own signature exactly as the swap would.
    const crafted = strangerId(3);
    const lookAlike = await landedOf(world, withSponsorSignature(signed));
    world.chain.answers.set(crafted, { ...lookAlike, version: 1n });
    world.chain.listing.push({ signature: crafted, ...at, err: null });
    await strangersInto(world, wire, 1, { ...at, from: 4 });
    await strangersInto(world, wire, 1, { ...at, from: 5, version: 'legacy' });
    world.chain.base.heights.finalized = 1_000_300n;
    const result = await status(world, id);
    expect(result.ok && result.value).toMatchObject({
      status: 'failed',
      failure: 'expired_unlanded',
    });
  });

  it('finds the swap between version 1 transactions', async () => {
    const { world, id, signed } = await submitted({ payer: 'jupiter' });
    const at = { slot: 401_000_100n, blockTime: null };
    await strangersInto(world, swapWireOf(world), 2, { ...at, version: 1n });
    const landed = withSponsorSignature(signed);
    const txId = signatureAt(landed, 0);
    world.chain.answers.set(txId, { ...(await landedOf(world, landed)), version: 0n });
    world.chain.listing.push({ signature: txId, ...at, err: null });
    await strangersInto(world, swapWireOf(world), 2, { ...at, from: 2, version: 1n });
    world.chain.base.heights.finalized = 1_000_300n;
    const result = await status(world, id);
    expect(result.ok && result.value).toMatchObject({ status: 'finalized', transactionId: txId });
  });

  it('an unknown version in the window stops a “never landed”', async () => {
    const { world, id } = await submitted({ payer: 'jupiter' });
    const at = { slot: 401_000_100n, blockTime: null };
    await strangersInto(world, swapWireOf(world), 1, { ...at, version: 2n });
    world.chain.base.heights.finalized = 1_000_300n;
    expect(await status(world, id)).toEqual({ ok: false, body: { error: 'chain_unavailable' } });
    expect(world.store.proposals.get(id)?.status).toBe('submitted');
  });

  it('never takes another version for the wallet’s own swap, whatever its ID says', async () => {
    const { world, id, signed } = await submitted();
    const own = signatureAt(signed, 0);
    world.chain.base.landed.set(own, { state: 'finalized', slot: 401_000_100n, failed: false });
    world.chain.answers.set(own, { ...(await landedOf(world, signed)), version: 1n });
    expect(await status(world, id)).toEqual({ ok: false, body: { error: 'chain_unavailable' } });
    expect(world.store.proposals.get(id)?.status).toBe('submitted');
  });

  it('the list settles a submitted swap too', async () => {
    const { world, id } = await submitted({ payer: 'jupiter' });
    world.chain.base.heights.finalized = 1_000_300n;
    const listed = await listOpenSwaps(world.user, world.deps);
    expect(listed.ok && listed.value.swaps.map((swap) => swap.status)).toEqual(['submitted']);
    expect(world.store.proposals.get(id)?.status).toBe('failed');
  });
});
