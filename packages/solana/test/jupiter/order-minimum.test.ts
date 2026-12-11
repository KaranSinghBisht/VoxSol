import { TOKENS } from '@voxsol/intents/tokens';
import { describe, expect, it } from 'vitest';
import type { RoutingFee } from '../../src/jupiter/order-fees';
import { sureMinimum } from '../../src/jupiter/order-minimum';
import { guaranteedOutput } from '../../src/swap/jupiter-route';

const fee = (bps: string): RoutingFee => ({
  mint: TOKENS.SOL.mint,
  symbol: 'SOL',
  platform: { bps, amount: null },
  total: { kind: 'rate_only', bps },
});

describe('sureMinimum', () => {
  it('takes the fee off a Metis route’s minimum, rounding down', () => {
    expect(sureMinimum(73_148_611n, 'metis', fee('2'))).toBe(73_133_981n);
    expect(sureMinimum(9_999n, 'metis', fee('1'))).toBe(9_998n);
  });

  it('counts part of a basis point as a whole one, as a route carries it', () => {
    expect(sureMinimum(1_000_000n, 'metis', fee('2.5'))).toBe(999_700n);
  });

  it('is what Jupiter says when nothing is charged, or a market maker fills it', () => {
    expect(sureMinimum(73_148_611n, 'metis', null)).toBe(73_148_611n);
    expect(sureMinimum(73_148_611n, 'jupiterz', fee('2'))).toBe(73_148_611n);
  });

  // Three orders Jupiter returned on 11 Dec 2026: the quote, the slippage and
  // the fee in the route's own data, and the minimum stated beside it.
  it.each([
    { quoted: 1_137_129n, slippageBps: 33, feeBps: 2, stated: 1_133_376n },
    { quoted: 35_189_903n, slippageBps: 33, feeBps: 2, stated: 35_073_776n },
    { quoted: 2_001_327n, slippageBps: 15, feeBps: 0, stated: 1_998_325n },
  ])('promises no more than the check finds guaranteed: $quoted', (order) => {
    const guaranteed = guaranteedOutput({
      inAmount: 1n,
      quotedOutAmount: order.quoted,
      slippageBps: order.slippageBps,
      platformFeeBps: order.feeBps,
      positiveSlippageBps: 0,
    });
    const charged = order.feeBps === 0 ? null : fee(String(order.feeBps));
    expect(sureMinimum(order.stated, 'metis', charged)).toBe(guaranteed);
  });
});
