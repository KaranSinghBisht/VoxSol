import { getBase58Decoder, getBase64Encoder, getTransactionDecoder } from '@solana/kit';
import { TOKENS } from '@voxsol/intents/tokens';
import { describe, expect, it } from 'vitest';
import { listOpenSwaps } from '../server/open-swaps';
import { planSwap } from '../server/plan';
import { swapStatus } from '../server/status';
import { submitSwap } from '../server/submit';
import { AMOUNT, MINIMUM, QUOTED } from './swap-fixtures';
import {
  landedOf,
  makeSwapWorld,
  signedBy,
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
  await submitSwap(world.user, plan.value.proposalId, { transaction: signed }, world.deps);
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
    world.chain.listingFails = false;
    world.chain.base.statusBehind = 10n;
    expect(await status(world, id)).toEqual({ ok: false, body: { error: 'chain_unavailable' } });
    expect(world.store.proposals.get(id)?.status).toBe('submitted');
    expect(world.store.ledger).toEqual([]);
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

  it('the list settles a submitted swap too', async () => {
    const { world, id } = await submitted({ payer: 'jupiter' });
    world.chain.base.heights.finalized = 1_000_300n;
    const listed = await listOpenSwaps(world.user, world.deps);
    expect(listed.ok && listed.value.swaps.map((swap) => swap.status)).toEqual(['submitted']);
    expect(world.store.proposals.get(id)?.status).toBe('failed');
  });
});
