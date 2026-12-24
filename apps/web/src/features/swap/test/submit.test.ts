import { getBase58Decoder, getBase64Encoder, getTransactionDecoder } from '@solana/kit';
import { TOKENS } from '@voxsol/intents/tokens';
import { describe, expect, it, vi } from 'vitest';
import { planSwap } from '../server/plan';
import { requoteSwap } from '../server/requote';
import { submitSwap } from '../server/submit';
import { bytesAddress } from '@/features/send/test/chain-fixtures';
import { MINIMUM, PROMISED, swapWire } from './swap-fixtures';
import {
  makeSwapWorld,
  signedBy,
  swapRequest,
  type SwapWorld,
  type SwapWorldOptions,
} from './swap-world';

async function planned(options: SwapWorldOptions = {}) {
  const world = await makeSwapWorld(options);
  const plan = await planSwap(world.user, swapRequest(world), world.deps);
  if (!plan.ok) throw new Error(plan.body.error);
  const signed = await signedBy(world, plan.value.transaction);
  return { world, plan: plan.value, signed };
}

function walletSignature(world: SwapWorld, wire: string): string {
  const transaction = getTransactionDecoder().decode(getBase64Encoder().encode(wire));
  const bytes = transaction.signatures[world.wallet.address];
  if (!bytes) throw new Error('unsigned');
  return getBase58Decoder().decode(bytes);
}

const submit = (
  world: SwapWorld,
  id: string,
  transaction: string,
  minOutputAmount = PROMISED.toString(),
) => submitSwap(world.user, id, { transaction, minOutputAmount }, world.deps);

describe('submitSwap: the transaction it issued, signed by the wallet', () => {
  it('claims once, hands it to /execute once, and records the approval and signature', async () => {
    const { world, plan, signed } = await planned();
    const signature = walletSignature(world, signed);
    world.jupiter.execute = {
      status: 200,
      body: { status: 'Success', code: 0, signature, slot: '400999000' },
    };
    const result = await submit(world, plan.proposalId, signed);
    expect(result).toEqual({
      ok: true,
      status: 200,
      value: { status: 'submitted', signature, transactionId: signature, failure: null },
    });
    expect(world.jupiter.executed).toEqual([{ signedTransaction: signed, requestId: 'req-1' }]);
    expect(world.store.proposals.get(plan.proposalId)?.status).toBe('submitted');
    expect(world.store.audit.map((row) => row.kind)).toEqual([
      'intent',
      'simulation',
      'approval',
      'signature',
    ]);
    expect(world.store.audit[2]?.data).toEqual({
      method: 'passkey',
      inputMint: TOKENS.USDC.mint,
      inputAmount: '10000000',
      outputMint: TOKENS.USDT.mint,
      minOutputAmount: PROMISED.toString(),
      recipientAddress: null,
      maxFeeLamports: '1000000',
    });
    // The ledger is written once, when the chain settles it: not at the claim.
    expect(world.store.ledger).toEqual([]);
  });

  it('hands nothing over on a second submit, at the same moment or later', async () => {
    const { world, plan, signed } = await planned();
    const [first, second] = await Promise.all([
      submit(world, plan.proposalId, signed),
      submit(world, plan.proposalId, signed),
    ]);
    const later = await submit(world, plan.proposalId, signed);
    expect(world.jupiter.executed).toHaveLength(1);
    for (const each of [first, second, later]) {
      expect(each.ok && each.value.status).toBe('submitted');
    }
  });

  it('keeps it submitted when /execute never answers: only the chain settles it', async () => {
    const { world, plan, signed } = await planned({ payer: 'jupiter' });
    world.jupiter.execute = 'network';
    const result = await submit(world, plan.proposalId, signed);
    expect(result).toEqual({
      ok: true,
      status: 200,
      value: {
        status: 'submitted',
        signature: walletSignature(world, signed),
        transactionId: null,
        failure: null,
      },
    });
    expect(world.jupiter.executed).toHaveLength(1);
    const executed = world.logs.find((line) => line.event === 'swap.executed');
    expect(executed?.info).toBe(true);
  });

  it('claims the re-quoted transaction with that quote’s own minimum', async () => {
    const { world, plan } = await planned();
    const wire = await swapWire({ ...world.shape, blockhash: bytesAddress(10) as never });
    const [first] = world.jupiter.orders;
    if (first === undefined) throw new Error('setup');
    world.jupiter.orders = [{ ...first, wire, minimum: MINIMUM + 1n }];
    const fresh = await requoteSwap(world.user, plan.proposalId, world.deps);
    if (!fresh.ok) throw new Error(fresh.body.error);
    const signed = await signedBy(world, fresh.value.transaction);
    const freshMinimum = MINIMUM + 1n;
    const freshPromise = freshMinimum - (freshMinimum * 2n) / 10_000n;
    await submit(world, plan.proposalId, signed, freshPromise.toString());
    expect(world.jupiter.executed[0]?.requestId).toBe('req-2');
    expect(world.store.audit.find((row) => row.kind === 'approval')?.data).toMatchObject({
      minOutputAmount: freshPromise.toString(),
    });
  });
});

describe('submitSwap refuses, and hands nothing over', () => {
  it('a transaction it never issued for this proposal', async () => {
    const { world, plan } = await planned();
    const never = await swapWire({ ...world.shape, blockhash: bytesAddress(11) as never });
    const theirs = await signedBy(world, never);
    expect(await submit(world, plan.proposalId, theirs)).toEqual({
      ok: false,
      body: { error: 'transaction_mismatch' },
    });
    expect(world.jupiter.executed).toEqual([]);
  });

  it('a transaction the wallet didn’t sign', async () => {
    const { world, plan } = await planned();
    expect(await submit(world, plan.proposalId, plan.transaction)).toEqual({
      ok: false,
      body: { error: 'signature_invalid' },
    });
    expect(world.jupiter.executed).toEqual([]);
  });

  it('a transaction with ten blocks of life left or fewer, and takes one with eleven', async () => {
    const { world, plan, signed } = await planned();
    // Its life ends at block 1,000,150, by Jupiter's word and the server's own.
    world.chain.base.heights.confirmed = 1_000_140n;
    expect(await submit(world, plan.proposalId, signed)).toEqual({
      ok: false,
      body: { error: 'blockhash_expired' },
    });
    expect(world.jupiter.executed).toEqual([]);
    world.chain.base.heights.confirmed = 1_000_139n;
    const result = await submit(world, plan.proposalId, signed);
    expect(result.ok && result.value.status).toBe('submitted');
    expect(world.jupiter.executed).toHaveLength(1);
  });

  it('refuses when Jupiter’s own last valid height is already inside the margin', async () => {
    const { world, plan, signed } = await planned({ lastValidBlockHeight: 1_000_100n });
    // The stored bound stays the later figure, for proving the swap never landed.
    expect(plan.lastValidBlockHeight).toBe('1000225');
    world.chain.base.heights.confirmed = 1_000_090n;
    expect(await submit(world, plan.proposalId, signed)).toEqual({
      ok: false,
      body: { error: 'blockhash_expired' },
    });
    expect(world.jupiter.executed).toEqual([]);
  });

  it('refuses when Jupiter’s stated height is above the server’s own bound', async () => {
    const { world, plan, signed } = await planned({ lastValidBlockHeight: 1_000_400n });
    // Stored bound is the later figure. The server's own limit is that less 75.
    expect(plan.lastValidBlockHeight).toBe('1000400');
    world.chain.base.heights.confirmed = 1_000_320n;
    expect(await submit(world, plan.proposalId, signed)).toEqual({
      ok: false,
      body: { error: 'blockhash_expired' },
    });
    expect(world.jupiter.executed).toEqual([]);
    expect(world.store.proposals.get(plan.proposalId)?.status).toBe('pending');
  });

  it('refuses when the chain height moves while the finalized height is read', async () => {
    const { world, plan, signed } = await planned();
    const read = world.chain.finalizedPoint.bind(world.chain);
    world.chain.finalizedPoint = () => {
      world.chain.base.heights.confirmed = 1_000_145n;
      return read();
    };
    expect(await submit(world, plan.proposalId, signed)).toEqual({
      ok: false,
      body: { error: 'blockhash_expired' },
    });
    expect(world.jupiter.executed).toEqual([]);
    expect(world.store.proposals.get(plan.proposalId)?.status).toBe('pending');
  });

  it('records the approved minimum when a fresh floor still covers it', async () => {
    const { world, plan } = await planned();
    const wire = await swapWire({ ...world.shape, blockhash: bytesAddress(12) as never });
    const [first] = world.jupiter.orders;
    if (first === undefined) throw new Error('setup');
    world.jupiter.orders = [{ ...first, wire, minimum: PROMISED + 1n }];
    const fresh = await requoteSwap(world.user, plan.proposalId, world.deps);
    if (!fresh.ok) throw new Error(fresh.body.error);
    const signed = await signedBy(world, fresh.value.transaction);
    await submit(world, plan.proposalId, signed, PROMISED.toString());
    expect(world.store.audit.find((row) => row.kind === 'approval')?.data).toMatchObject({
      minOutputAmount: PROMISED.toString(),
    });
  });

  it('refuses an approved minimum outside the fresh floor, and claims nothing', async () => {
    const { world, plan, signed } = await planned();
    const below = await submit(world, plan.proposalId, signed, (PROMISED - 1n).toString());
    expect(below).toEqual({ ok: false, body: { error: 'check_refused' } });
    expect(world.jupiter.executed).toEqual([]);
    expect(world.store.proposals.get(plan.proposalId)?.status).toBe('pending');
    const above = await submit(world, plan.proposalId, signed, (MINIMUM + 1n).toString());
    expect(above).toEqual({ ok: false, body: { error: 'check_refused' } });
    expect(world.store.proposals.get(plan.proposalId)?.status).toBe('pending');
  });

  it('while another action of the user’s is on its way', async () => {
    const { world, plan, signed } = await planned();
    world.store.otherActionInFlight = true;
    expect(await submit(world, plan.proposalId, signed)).toEqual({
      ok: false,
      body: { error: 'action_in_flight' },
    });
    expect(world.jupiter.executed).toEqual([]);
    expect(world.store.proposals.get(plan.proposalId)?.status).toBe('pending');
  });

  it('a proposal past its 10 minutes', async () => {
    const { world, plan, signed } = await planned();
    world.now += 11 * 60 * 1000;
    expect(await submit(world, plan.proposalId, signed)).toEqual({
      ok: false,
      body: { error: 'expired' },
    });
  });

  it('a proposal called off, or one whose ten minutes end while it is claimed', async () => {
    const { world, plan, signed } = await planned();
    vi.spyOn(world.store, 'claim').mockResolvedValueOnce({ outcome: 'expired' });
    expect(await submit(world, plan.proposalId, signed)).toEqual({
      ok: false,
      body: { error: 'expired' },
    });
    await world.store.cancel(world.user.id, plan.proposalId);
    expect(await submit(world, plan.proposalId, signed)).toEqual({
      ok: false,
      body: { error: 'not_pending' },
    });
    expect(world.jupiter.executed).toEqual([]);
  });

  it('one the database wouldn’t claim, and logs why nothing was sent', async () => {
    const { world, plan, signed } = await planned();
    vi.spyOn(world.store, 'claim').mockRejectedValueOnce(new Error('connection lost'));
    expect(await submit(world, plan.proposalId, signed)).toEqual({
      ok: false,
      body: { error: 'unavailable' },
    });
    expect(world.jupiter.executed).toEqual([]);
    expect(world.logs.find((line) => line.event === 'swap.execute_not_sent')?.fields).toEqual({
      code: 'claim_failed',
    });
  });
});
