import type { Blockhash } from '@solana/kit';
import { TOKENS } from '@voxsol/intents/tokens';
import { describe, expect, it, vi } from 'vitest';
import { bytesAddress } from '@/features/send/test/chain-fixtures';
import { SWAP_FEE_CEILING } from '../bounds';
import { planSwap } from '../server/plan';
import { MAX_ISSUED_PER_SWAP, requoteSwap } from '../server/requote';
import {
  MINIMUM,
  opensThirdAccount,
  priorityFee,
  PROMISED,
  QUOTED,
  swapWire,
  type SwapShape,
} from './swap-fixtures';
import { makeSwapWorld, swapRequest, type SwapWorld } from './swap-world';

describe('planSwap: a quote from Jupiter, checked and stored', () => {
  it('stores the proposal, its intent and simulation, and the issued transaction with its order', async () => {
    const world = await makeSwapWorld();
    const result = await planSwap(world.user, swapRequest(world), world.deps);
    if (!result.ok) throw new Error(result.body.error);
    expect(result.status).toBe(201);
    const { value } = result;
    expect(value.facts).toMatchObject({
      from: 'USDC',
      to: 'USDT',
      amount: '10000000',
      quoted: QUOTED.toString(),
      minimum: MINIMUM.toString(),
      routingFee: null,
      payer: 'wallet',
      networkFee: '5000',
      accountDeposit: '0',
      venues: ['Test Pool'],
      quoteExpiresAt: null,
    });
    expect(value.valuation).toMatchObject({ currency: 'INR', value: '900.00', inrPerUsd: 90 });
    const stored = world.store.proposals.get(value.proposalId);
    expect([stored?.status, stored?.amount, stored?.minOutput]).toEqual([
      'pending',
      10_000_000n,
      PROMISED,
    ]);
    expect(world.store.audit.map((row) => row.kind)).toEqual(['intent', 'simulation']);
    const [issued] = world.store.issued.get(value.proposalId) ?? [];
    expect(issued?.orderRequestId).toBe('req-1');
    expect(issued?.minOutput).toBe(MINIMUM);
    // The server's own bound: its newest blockhash's life plus a margin, above Jupiter's word.
    expect(issued?.lastValidBlockHeight).toBe(1_000_000n + 150n + 75n);
    expect(value.lastValidBlockHeight).toBe('1000225');
  });

  it('states Jupiter’s fee: its mint, its rate and what it comes to', async () => {
    const world = await makeSwapWorld({ feeBps: 20, platformFeeBps: 20 });
    const result = await planSwap(world.user, swapRequest(world), world.deps);
    if (!result.ok) throw new Error(result.body.error);
    expect(result.value.facts.routingFee).toEqual({
      mint: TOKENS.USDC.mint,
      bps: '20',
      amount: '20000',
    });
  });

  it('says a gasless order is paid by Jupiter, and the wallet pays no network fee', async () => {
    const world = await makeSwapWorld({ payer: 'jupiter' });
    const result = await planSwap(world.user, swapRequest(world), world.deps);
    if (!result.ok) throw new Error(result.body.error);
    expect([result.value.facts.payer, result.value.facts.networkFee]).toEqual(['jupiter', '0']);
  });
});

describe('planSwap: an order the server’s check refuses', () => {
  const STRANGE = { extra: [{ programAddress: bytesAddress(120), data: new Uint8Array(1) }] };
  const DEAR = { extra: priorityFee(SWAP_FEE_CEILING + 1n) };
  const ELSEWHERE = { destination: TOKENS.USDT.mint as never };

  /** Jupiter's next orders, each with something about it; a plain one is `{}`. */
  async function nextOrders(world: SwapWorld, ...orders: Partial<SwapShape>[]) {
    const wires = await Promise.all(orders.map((each) => swapWire({ ...world.shape, ...each })));
    world.jupiter.orders = wires.map((wire) => ({ wallet: world.wallet.address, wire }));
  }
  const reasons = (world: SwapWorld) => world.logs.map((line) => line.fields.reason);

  it.each([
    ['a program the check doesn’t know', STRANGE, 'program_not_allowed'],
    ['a priority fee over the ceiling', DEAR, 'fee_too_high'],
  ] as const)('asks for another when it has %s', async (_name, order, reason) => {
    const world = await makeSwapWorld();
    await nextOrders(world, order, {});
    const result = await planSwap(world.user, swapRequest(world), world.deps);
    if (!result.ok) throw new Error(result.body.error);
    expect(world.store.issued.get(result.value.proposalId)?.[0]?.orderRequestId).toBe('req-2');
    expect(reasons(world)).toEqual([reason]);
  });

  it('asks for another when the route opens an account for a third token', async () => {
    const world = await makeSwapWorld();
    const through = { extra: [await opensThirdAccount(world.wallet.address)] };
    await nextOrders(world, through, {});
    const result = await planSwap(world.user, swapRequest(world), world.deps);
    if (!result.ok) throw new Error(result.body.error);
    expect(world.store.issued.get(result.value.proposalId)?.[0]?.orderRequestId).toBe('req-2');
    expect(reasons(world)).toEqual(['instruction_not_allowed']);
  });

  it('never takes one that does, however often Jupiter offers it', async () => {
    const world = await makeSwapWorld();
    const through = { extra: [await opensThirdAccount(world.wallet.address)] };
    await nextOrders(world, through, through);
    const result = await planSwap(world.user, swapRequest(world), world.deps);
    expect(result).toEqual({ ok: false, body: { error: 'order_unsupported' } });
    expect(world.store.proposals.size).toBe(0);
  });

  it('asks for another when the first one’s simulation failed', async () => {
    const world = await makeSwapWorld();
    const { observation } = world.chain;
    let simulated = 0;
    const moody: SwapWorld['deps'] = {
      ...world.deps,
      chain: {
        ...world.chain,
        observation: {
          getAccounts: (asked) => observation.getAccounts(asked),
          simulate: async (...asked) => {
            simulated += 1;
            const answer = await observation.simulate(...asked);
            return simulated === 1 ? { ...answer, failed: true } : answer;
          },
        },
      },
    };
    expect((await planSwap(world.user, swapRequest(world), moody)).ok).toBe(true);
    expect(reasons(world)).toEqual(['simulation_failed']);
  });

  it('asks no more than twice, and stores nothing', async () => {
    const world = await makeSwapWorld();
    await nextOrders(world, STRANGE);
    const result = await planSwap(world.user, swapRequest(world), world.deps);
    expect(result).toEqual({ ok: false, body: { error: 'order_unsupported' } });
    expect(world.jupiter.requestIds).toEqual(['req-1', 'req-2']);
    expect(world.store.proposals.size).toBe(0);
  });

  it('asks for no other when the order tried to take the money elsewhere', async () => {
    const world = await makeSwapWorld();
    await nextOrders(world, ELSEWHERE, {});
    const result = await planSwap(world.user, swapRequest(world), world.deps);
    expect(result).toEqual({ ok: false, body: { error: 'check_refused' } });
    expect(world.jupiter.requestIds).toHaveLength(1);
  });

  it('asks for another at a re-quote too, and hands over the one that passed', async () => {
    const world = await makeSwapWorld();
    const planned = await planSwap(world.user, swapRequest(world), world.deps);
    if (!planned.ok) throw new Error(planned.body.error);
    await nextOrders(world, STRANGE, { blockhash: bytesAddress(10) as string as Blockhash });
    const passing = world.jupiter.orders[1]?.wire;
    const fresh = await requoteSwap(world.user, planned.value.proposalId, world.deps);
    expect(fresh.ok && fresh.value.transaction).toBe(passing);
    const issued = world.store.issued.get(planned.value.proposalId) ?? [];
    expect(issued.map((each) => each.orderRequestId)).toEqual(['req-1', 'req-3']);
  });
});

describe('planSwap refuses', () => {
  it('while a send or swap of the user’s is on its way', async () => {
    const world = await makeSwapWorld();
    world.store.otherActionInFlight = true;
    const result = await planSwap(world.user, swapRequest(world), world.deps);
    expect(result).toEqual({ ok: false, body: { error: 'action_in_flight' } });
    expect(world.jupiter.requestIds).toEqual([]);
  });

  it('a wallet that isn’t the user’s, or a user not onboarded', async () => {
    const world = await makeSwapWorld();
    const other = {
      ...swapRequest(world),
      wallet: TOKENS.USDC.mint as typeof world.wallet.address,
    };
    expect(await planSwap(world.user, other, world.deps)).toEqual({
      ok: false,
      body: { error: 'wrong_wallet' },
    });
    const fresh = { ...world.user, onboarded: false };
    expect(await planSwap(fresh, swapRequest(world), world.deps)).toEqual({
      ok: false,
      body: { error: 'onboarding_required' },
    });
  });

  it('a screened wallet, and screening that can’t say', async () => {
    const world = await makeSwapWorld();
    world.listed.add(world.wallet.address);
    expect(await planSwap(world.user, swapRequest(world), world.deps)).toEqual({
      ok: false,
      body: { error: 'own_wallet_blocked' },
    });
    expect(world.logs.map((line) => line.event)).toEqual(['swap.screening_refused']);
    expect(JSON.stringify(world.logs)).not.toContain(world.wallet.address);
    const blind = await makeSwapWorld();
    blind.sanctions = { ok: false, reason: 'no_list' };
    expect(await planSwap(blind.user, swapRequest(blind), blind.deps)).toEqual({
      ok: false,
      body: { error: 'screening_unavailable' },
    });
  });

  it('over the ₹10,000 cap, with the value', async () => {
    const world = await makeSwapWorld();
    const result = await planSwap(world.user, swapRequest(world, '120'), world.deps);
    expect(result).toEqual({ ok: false, body: { error: 'over_cap', valueInr: '10800.00' } });
  });

  it('a rupee amount of SOL, and no prices at all', async () => {
    const world = await makeSwapWorld();
    const sol = {
      ...swapRequest(world),
      intent: {
        type: 'swap' as const,
        from: 'SOL' as const,
        to: 'USDC' as const,
        amount: { value: '500', unit: 'inr' as const },
      },
    };
    expect(await planSwap(world.user, sol, world.deps)).toEqual({
      ok: false,
      body: { error: 'token_amount_required' },
    });
    world.prices = 'throws';
    expect(await planSwap(world.user, swapRequest(world), world.deps)).toEqual({
      ok: false,
      body: { error: 'value_unknown' },
    });
  });

  it('a wallet without the input, or one that would spend into the SOL reserve', async () => {
    const poor = await makeSwapWorld({ heldUsdc: 1_000_000n });
    expect(await planSwap(poor.user, swapRequest(poor), poor.deps)).toEqual({
      ok: false,
      body: { error: 'insufficient_balance' },
    });
    const thin = await makeSwapWorld({ walletSol: 12_000_000n });
    const sol = {
      ...swapRequest(thin),
      intent: {
        type: 'swap' as const,
        from: 'SOL' as const,
        to: 'USDC' as const,
        amount: { value: '0.01', unit: 'token' as const },
      },
    };
    expect(await planSwap(thin.user, sol, thin.deps)).toEqual({
      ok: false,
      body: { error: 'sol_reserve', maxSol: '0.007' },
    });
    expect(thin.jupiter.requestIds).toEqual([]);
  });

  it('a wallet with nothing in it, or a token account with nothing in it', async () => {
    const world = await makeSwapWorld();
    const { before } = world.scenario;
    (before as Map<string, unknown>).clear();
    expect(await planSwap(world.user, swapRequest(world), world.deps)).toEqual({
      ok: false,
      body: { error: 'insufficient_balance' },
    });
    const sol = {
      ...swapRequest(world),
      intent: {
        type: 'swap' as const,
        from: 'SOL' as const,
        to: 'USDC' as const,
        amount: { value: '0.01', unit: 'token' as const },
      },
    };
    // Nothing above the reserve can go, so no figure is offered.
    expect(await planSwap(world.user, sol, world.deps)).toEqual({
      ok: false,
      body: { error: 'sol_reserve' },
    });
  });

  it('an amount of nothing, or finer than the token goes', async () => {
    const world = await makeSwapWorld();
    for (const value of ['0', '0.0000001']) {
      expect(await planSwap(world.user, swapRequest(world, value), world.deps)).toEqual({
        ok: false,
        body: { error: 'amount_invalid' },
      });
    }
    expect(world.jupiter.requestIds).toEqual([]);
  });

  it('a total fee over the app’s bound, with the figure', async () => {
    const world = await makeSwapWorld({ feeBps: 350, platformFeeBps: 350 });
    const result = await planSwap(world.user, swapRequest(world), world.deps);
    expect(result).toEqual({ ok: false, body: { error: 'fee_too_high', feePercent: '3.50' } });
    expect(world.store.proposals.size).toBe(0);
  });

  it('a router VoxSol can’t check, an integrator fee, and Jupiter being down', async () => {
    const dflow = await makeSwapWorld({ router: 'dflow' });
    expect(await planSwap(dflow.user, swapRequest(dflow), dflow.deps)).toEqual({
      ok: false,
      body: { error: 'order_unsupported' },
    });
    const referral = await makeSwapWorld({ referral: true });
    expect(await planSwap(referral.user, swapRequest(referral), referral.deps)).toEqual({
      ok: false,
      body: { error: 'check_refused' },
    });
    const down = await makeSwapWorld();
    down.jupiter.orderStatus = 503;
    expect(await planSwap(down.user, swapRequest(down), down.deps)).toEqual({
      ok: false,
      body: { error: 'quote_unavailable' },
    });
    const limited = await makeSwapWorld();
    limited.jupiter.orderStatus = 429;
    expect(await planSwap(limited.user, swapRequest(limited), limited.deps)).toEqual({
      ok: false,
      body: { error: 'rate_limited' },
    });
  });

  it('a transaction that pays another account, swaps other mints, or floors below the quote', async () => {
    const elsewhere = await makeSwapWorld({ destination: TOKENS.USDT.mint as never });
    const paid = await planSwap(elsewhere.user, swapRequest(elsewhere), elsewhere.deps);
    expect(paid).toEqual({ ok: false, body: { error: 'check_refused' } });
    const swapped = await makeSwapWorld({ swapMints: true });
    expect(await planSwap(swapped.user, swapRequest(swapped), swapped.deps)).toEqual({
      ok: false,
      body: { error: 'check_refused' },
    });
    const floored = await makeSwapWorld({ slippageBps: 9_000 });
    expect(await planSwap(floored.user, swapRequest(floored), floored.deps)).toEqual({
      ok: false,
      body: { error: 'check_refused' },
    });
    expect(floored.logs.map((line) => line.fields.reason)).toContain('output_too_low');
  });
});

describe('planSwap takes', () => {
  it('a swap of every USDC held, from a wallet with only its SOL reserve', async () => {
    const world = await makeSwapWorld({ heldUsdc: 10_000_000n, walletSol: 5_000_000n });
    const result = await planSwap(world.user, swapRequest(world), world.deps);
    if (!result.ok) throw new Error(result.body.error);
    expect(result.value.facts.amount).toBe('10000000');
  });
});

describe('requoteSwap refuses', () => {
  async function pending() {
    const world = await makeSwapWorld();
    const plan = await planSwap(world.user, swapRequest(world), world.deps);
    if (!plan.ok) throw new Error(plan.body.error);
    const id = plan.value.proposalId;
    return { world, id, requote: () => requoteSwap(world.user, id, world.deps) };
  }

  it(`a quote past ${String(MAX_ISSUED_PER_SWAP)}, without asking Jupiter`, async () => {
    const { world, id, requote } = await pending();
    const [first] = world.store.issued.get(id) ?? [];
    if (first === undefined) throw new Error('setup');
    const issued = (count: number) =>
      Array.from({ length: count }, (_, n) => ({ ...first, messageHash: String(n) }));
    world.store.issued.set(id, issued(MAX_ISSUED_PER_SWAP));
    expect(await requote()).toEqual({ ok: false, body: { error: 'reissue_limit' } });
    expect(world.jupiter.requestIds).toEqual(['req-1']);
    world.store.issued.set(id, issued(MAX_ISSUED_PER_SWAP - 1));
    expect((await requote()).ok).toBe(true);
  });

  it('one the database wouldn’t record, so nothing unrecorded is ever handed over', async () => {
    const { world, requote } = await pending();
    for (const outcome of ['expired', 'not_pending', 'reissue_limit'] as const) {
      vi.spyOn(world.store, 'recordRequote').mockResolvedValueOnce(outcome);
      expect(await requote()).toEqual({ ok: false, body: { error: outcome } });
    }
  });
});
