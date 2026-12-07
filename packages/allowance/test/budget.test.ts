// Sizing per-token totals so that together they stay under the ₹2,000 cap,
// even after prices rise by the chosen headroom.

import { describe, expect, it } from 'vitest';

import { sizeTotals, type BudgetToken, type TokenTotal } from '../src';
import { USDC, USDT, WSOL } from './harness/tokens';

const CAP = 200_000n; // ₹2,000 in paise

// Prices in paise per whole token: SOL ₹12,000, USDC ₹84.50, USDT ₹84.40.
const TOKENS: BudgetToken[] = [
  { mint: WSOL, decimals: 9, priceMinor: 1_200_000n, shareBps: 4_000 },
  { mint: USDC, decimals: 6, priceMinor: 8_450n, shareBps: 4_000 },
  { mint: USDT, decimals: 6, priceMinor: 8_440n, shareBps: 2_000 },
];

/**
 * Exact value of the totals at prices scaled by (1 + rise), compared with the
 * cap without rounding: Σ total × price × (1 + rise) / 10^decimals ≤ cap.
 */
function withinCap(totals: TokenTotal[], riseBps: number): boolean {
  const common = 10n ** 18n;
  const value = totals.reduce((sum, { mint, total }) => {
    const t = TOKENS.find((token) => token.mint === mint);
    if (t === undefined) {
      throw new Error('missing token');
    }
    return sum + total * t.priceMinor * 10n ** BigInt(18 - t.decimals);
  }, 0n);
  return value * (10_000n + BigInt(riseBps)) <= CAP * common * 10_000n;
}

describe('sizing totals under one cap', () => {
  it('gives the worked example in the README', () => {
    const totals = sizeTotals({ capMinor: CAP, headroomBps: 2_500, tokens: TOKENS });
    expect(totals.map((t) => t.total)).toEqual([
      53_333_333n, // 0.0533 SOL: ₹640 today, ₹800 after a 25% rise
      7_573_964n, // 7.57 USDC: ₹640
      3_791_469n, // 3.79 USDT: ₹320
    ]);
  });

  it('stays under the cap after every price rises by the headroom, and not by much more', () => {
    for (const headroomBps of [0, 1_000, 2_500, 5_000]) {
      const totals = sizeTotals({ capMinor: CAP, headroomBps, tokens: TOKENS });
      expect(withinCap(totals, headroomBps)).toBe(true);
      // Rounding down costs at most a few base units, so a rise just past the
      // headroom (1%) breaks the cap: the totals use the room they are given.
      expect(withinCap(totals, headroomBps + 100)).toBe(false);
    }
  });

  it('refuses shares over 100%, a zero price and impossible decimals', () => {
    const over = TOKENS.map((t) => ({ ...t, shareBps: 5_000 }));
    expect(() => sizeTotals({ capMinor: CAP, headroomBps: 0, tokens: over })).toThrow(RangeError);
    const free = [{ ...TOKENS[0], priceMinor: 0n } as BudgetToken];
    expect(() => sizeTotals({ capMinor: CAP, headroomBps: 0, tokens: free })).toThrow(RangeError);
    const odd = [{ ...TOKENS[1], decimals: 19 } as BudgetToken];
    expect(() => sizeTotals({ capMinor: CAP, headroomBps: 0, tokens: odd })).toThrow(RangeError);
  });
});
