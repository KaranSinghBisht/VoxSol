import * as verify from '@voxsol/solana/verify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkOrder } from '../server/check';
import { AMOUNT } from './swap-fixtures';
import { makeSwapWorld, type SwapWorldOptions } from './swap-world';

vi.mock('@voxsol/solana/verify', { spy: true });

afterEach(() => {
  vi.mocked(verify.checkTransaction).mockReset();
});

/** An order from the fake Jupiter, as the server would hold it to the check. */
async function ordered(options: SwapWorldOptions = {}) {
  const world = await makeSwapWorld(options);
  const spec = { wallet: world.wallet.address, from: 'USDC', to: 'USDT', amount: AMOUNT } as const;
  const order = await world.jupiter.client.order({
    inputMint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    outputMint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
    amount: AMOUNT,
    taker: world.wallet.address,
  });
  return { world, spec, order };
}

describe('checkOrder: the check’s refusals as the swap routes answer them', () => {
  it('names each, and asks for another order only where Jupiter’s next pick may pass', async () => {
    const { world, spec, order } = await ordered();
    const answers: Record<string, string> = {};
    for (const reason of verify.REFUSAL_REASONS) {
      vi.mocked(verify.checkTransaction).mockResolvedValueOnce({ ok: false, reason });
      const checked = await checkOrder(world.deps, spec, order);
      if (checked.ok) throw new Error(`passed on ${reason}`);
      expect(world.logs.at(-1)).toEqual({
        event: 'swap.server_check_refused',
        fields: { reason },
      });
      answers[reason] = `${checked.body.error}${checked.another ? ', another' : ''}`;
    }
    const plain = Object.entries(answers).filter(([, answer]) => answer !== 'check_refused');
    expect(Object.fromEntries(plain)).toEqual({
      simulation_unavailable: 'chain_unavailable',
      lookup_table_unavailable: 'chain_unavailable',
      simulation_failed: 'simulation_failed, another',
      state_changed: 'simulation_failed, another',
      sol_reserve: 'sol_reserve',
      program_not_allowed: 'order_unsupported, another',
      instruction_not_allowed: 'order_unsupported, another',
      fee_too_high: 'network_fee_too_high, another',
    });
  });

  it('refuses a fee whose rate it can’t read before checking anything, and asks for no other', async () => {
    const { world, spec, order } = await ordered();
    const total = { kind: 'rate', bps: 'a lot' } as const;
    const routingFee = { ...order.facts.routingFee, mint: 'x', total } as never;
    const odd = { ...order, facts: { ...order.facts, routingFee } };
    expect(await checkOrder(world.deps, spec, odd)).toEqual({
      ok: false,
      body: { error: 'check_refused' },
      another: false,
    });
    expect(verify.checkTransaction).not.toHaveBeenCalled();
  });
});
