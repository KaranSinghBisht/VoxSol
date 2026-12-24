import { DbError } from '@voxsol/db';
import { describe, expect, it, vi } from 'vitest';
import { bytesAddress } from '@/features/send/test/chain-fixtures';
import { OpenSwapsResponse } from '../contract';
import { cancelSwap, listOpenSwaps, MAX_SETTLED_PER_LIST } from '../server/open-swaps';
import { planSwap } from '../server/plan';
import { submitSwap } from '../server/submit';
import { AMOUNT, PROMISED, swapWire } from './swap-fixtures';
import { makeSwapWorld, signedBy, swapRequest, type SwapWorld } from './swap-world';

const TEN_MINUTES = 10 * 60 * 1000;

/** The nth swap planned in `world`, on its own blockhash, as Jupiter would quote it. */
async function planned(world: SwapWorld, n = 0) {
  const blockhash = bytesAddress(60 + n) as never;
  const wire = await swapWire({ ...world.shape, blockhash });
  world.jupiter.orders = [{ wallet: world.wallet.address, wire }];
  const plan = await planSwap(world.user, swapRequest(world), world.deps);
  if (!plan.ok) throw new Error(plan.body.error);
  return plan.value;
}

/** A swap planned and submitted; /execute's answer never came back. */
async function submitted(world: SwapWorld) {
  const plan = await planned(world, 9);
  world.jupiter.execute = 'network';
  const transaction = await signedBy(world, plan.transaction);
  const minOutputAmount = PROMISED.toString();
  const sent = await submitSwap(
    world.user,
    plan.proposalId,
    { transaction, minOutputAmount },
    world.deps,
  );
  if (!sent.ok || sent.value.signature === null) throw new Error('not submitted');
  return { id: plan.proposalId, signature: sent.value.signature };
}

async function listed(world: SwapWorld) {
  const result = await listOpenSwaps(world.user, world.deps);
  if (!result.ok) throw new Error(result.body.error);
  return OpenSwapsResponse.parse(result.value).swaps;
}

const cancel = (world: SwapWorld, id: string) => cancelSwap(world.user, id, world.deps);

describe('GET /api/swaps: the open swaps', () => {
  it('lists a pending swap with its facts and its plan’s prices, and nothing to follow', async () => {
    const world = await makeSwapWorld();
    const plan = await planned(world);
    expect(await listed(world)).toEqual([
      {
        proposalId: plan.proposalId,
        status: 'pending',
        expiresAt: plan.expiresAt,
        facts: { from: 'USDC', to: 'USDT', amount: AMOUNT.toString() },
        prices: { usdPrices: { SOL: 80, USDC: 1, USDT: 1 }, inrPerUsd: 90 },
        signature: null,
        lastValidBlockHeight: null,
      },
    ]);
  });

  it('lists a submitted one with the signature to follow and its last block', async () => {
    const world = await makeSwapWorld();
    const { id, signature } = await submitted(world);
    expect(await listed(world)).toMatchObject([
      { proposalId: id, status: 'submitted', signature, lastValidBlockHeight: '1000225' },
    ]);
  });

  it('leaves out one past its ten minutes, and one called off', async () => {
    const world = await makeSwapWorld();
    const old = await planned(world);
    const row = world.store.proposals.get(old.proposalId);
    if (row === undefined) throw new Error('setup');
    // As the database keeps it: pending until the daily job marks it expired.
    const open = vi.spyOn(world.store, 'openSwaps').mockResolvedValue([row]);
    expect(await listed(world)).toHaveLength(1);
    world.now += TEN_MINUTES;
    expect(await listed(world)).toEqual([]);
    open.mockResolvedValue([{ ...row, status: 'cancelled' }]);
    expect(await listed(world)).toEqual([]);
  });

  it('settles the submitted one however many newer ones wait', async () => {
    const world = await makeSwapWorld();
    const { id } = await submitted(world);
    const waiting = [];
    for (let n = 1; n <= MAX_SETTLED_PER_LIST; n += 1) {
      const row = world.store.proposals.get(id);
      if (row === undefined) throw new Error('setup');
      waiting.push({
        ...row,
        id: `00000000-0000-4000-9000-00000000010${String(n)}`,
        status: 'pending' as const,
        signature: null,
        claimed: null,
      });
    }
    const [sent] = await world.store.openSwaps(world.user.id);
    if (sent === undefined) throw new Error('setup');
    vi.spyOn(world.store, 'openSwaps').mockResolvedValue([...waiting, sent]);
    world.chain.base.heights.finalized = 1_000_226n;
    await listed(world);
    expect(world.store.proposals.get(id)?.status).toBe('failed');
  });

  it('still lists one the RPC can’t read, or whose outcome can’t be stored, and logs why', async () => {
    const world = await makeSwapWorld();
    const { id } = await submitted(world);
    world.chain.base.statusFails = true;
    expect((await listed(world)).map((swap) => swap.proposalId)).toEqual([id]);
    world.chain.base.statusFails = false;
    world.chain.base.heights.finalized = 1_000_226n;
    vi.spyOn(world.store, 'settle').mockRejectedValue(new DbError('invalid_input'));
    expect((await listed(world)).map((swap) => swap.proposalId)).toEqual([id]);
    expect(world.logs.filter((line) => line.event === 'swap.settle_skipped')).toEqual([
      { event: 'swap.settle_skipped', fields: { step: 'open_swaps', error: 'Error' } },
      {
        event: 'swap.settle_skipped',
        fields: { step: 'open_swaps', error: 'DbError (invalid_input)' },
      },
    ]);
  });

  it('settles nothing for a user with no wallet, and answers unavailable with no database', async () => {
    const world = await makeSwapWorld();
    const { id } = await submitted(world);
    world.chain.base.heights.finalized = 1_000_226n;
    const nobody = { ...world.user, wallet: null };
    expect((await listOpenSwaps(nobody, world.deps)).ok).toBe(true);
    expect(world.store.proposals.get(id)?.status).toBe('submitted');
    world.store.broken = true;
    expect(await listOpenSwaps(world.user, world.deps)).toEqual({
      ok: false,
      body: { error: 'unavailable' },
    });
  });
});

describe('POST /api/swaps while a swap is on its way', () => {
  const next = async (world: SwapWorld) => {
    const wire = await swapWire({ ...world.shape, blockhash: bytesAddress(71) as never });
    world.jupiter.orders = [{ wallet: world.wallet.address, wire }];
    const plan = await planSwap(world.user, swapRequest(world), world.deps);
    return plan.ok ? 'planned' : plan.body.error;
  };

  it('settles one the chain has decided and nobody asked about, and plans the next', async () => {
    const world = await makeSwapWorld();
    const { id } = await submitted(world);
    expect(await next(world)).toBe('action_in_flight');
    // It can no longer land, and it never did.
    world.chain.base.heights.finalized = 1_000_226n;
    expect(await next(world)).toBe('planned');
    expect(world.store.proposals.get(id)?.status).toBe('failed');
  });

  it('refuses when the chain can’t say, and decides nothing', async () => {
    const world = await makeSwapWorld();
    const { id } = await submitted(world);
    world.chain.base.heights.finalized = 1_000_226n;
    world.chain.base.statusFails = true;
    expect(await next(world)).toBe('action_in_flight');
    expect(world.store.proposals.get(id)?.status).toBe('submitted');
    expect(world.logs).toContainEqual({
      event: 'swap.settle_skipped',
      fields: { step: 'swap_plan', error: 'Error' },
    });
  });
});

describe('POST /api/swaps/{id}/cancel', () => {
  const OFF = { status: 'cancelled', signature: null, transactionId: null, failure: null };

  it('calls off a pending swap, and answers the same twice', async () => {
    const world = await makeSwapWorld();
    const { proposalId } = await planned(world);
    expect(await cancel(world, proposalId)).toEqual({ ok: true, status: 200, value: OFF });
    expect(await cancel(world, proposalId)).toEqual({ ok: true, status: 200, value: OFF });
    expect(world.store.audit.filter((row) => row.kind === 'outcome')).toHaveLength(1);
  });

  it('refuses one on its way without asking the store, and one that isn’t the user’s', async () => {
    const world = await makeSwapWorld();
    const { id } = await submitted(world);
    const asked = vi.spyOn(world.store, 'cancel');
    expect(await cancel(world, id)).toEqual({ ok: false, body: { error: 'not_pending' } });
    expect(asked).not.toHaveBeenCalled();
    const unknown = '00000000-0000-4000-9000-999999999999';
    expect(await cancel(world, unknown)).toEqual({
      ok: false,
      body: { error: 'proposal_not_found' },
    });
  });

  it('answers by what another tab did in between: called off is called off, sent is refused', async () => {
    const world = await makeSwapWorld();
    const { proposalId } = await planned(world);
    const first = vi.spyOn(world.store, 'cancel');
    first.mockResolvedValueOnce({ outcome: 'not_pending', status: 'cancelled' });
    expect(await cancel(world, proposalId)).toEqual({ ok: true, status: 200, value: OFF });
    first.mockResolvedValueOnce({ outcome: 'not_pending', status: 'submitted' });
    expect(await cancel(world, proposalId)).toEqual({ ok: false, body: { error: 'not_pending' } });
  });
});
