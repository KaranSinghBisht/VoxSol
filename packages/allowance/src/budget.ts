// The plan caps the allowance at ₹2,000 across all tokens. Swig cannot say
// that: it caps each token in its own units, with no prices. So VoxSol sizes
// one total per token from today's prices, leaving headroom for prices to
// rise before the totals are sized again (at each monthly refill), so that
// the sum of what the totals can move stays at or under the cap.
//
// What can leave through the trade role is each token's total at that
// token's price, summed; a round trip (USDC to SOL and back) draws on both
// totals, so the sum of totals is the bound.

import type { Address } from '@solana/kit';

const BPS = 10_000n;

export interface BudgetToken {
  readonly mint: Address;
  readonly decimals: number;
  /**
   * Today's price of one whole token, in the cap's minor units (paise),
   * rounded up: a price rounded down would size a larger total than is safe.
   */
  readonly priceMinor: bigint;
  /** This token's share of the cap, in basis points. */
  readonly shareBps: number;
}

export interface BudgetInput {
  /** The cap in minor units: ₹2,000 is 200,000 paise. */
  readonly capMinor: bigint;
  /** The price rise every total must stay safe against, in basis points (2,500 = 25%). */
  readonly headroomBps: number;
  readonly tokens: readonly BudgetToken[];
}

export interface TokenTotal {
  readonly mint: Address;
  /** Base units for this token's TokenLimit. */
  readonly total: bigint;
}

function validate(input: BudgetInput): void {
  const shares = input.tokens.reduce((sum, t) => sum + t.shareBps, 0);
  if (input.capMinor < 0n || input.headroomBps < 0 || shares > Number(BPS)) {
    throw new RangeError('Cap, headroom or shares out of range');
  }
  for (const t of input.tokens) {
    if (t.priceMinor <= 0n || t.shareBps < 0 || t.decimals < 0 || t.decimals > 18) {
      throw new RangeError('Each token needs a positive price, a share and 0 to 18 decimals');
    }
  }
}

/**
 * total = cap × share ÷ (1 + headroom) ÷ price, in base units, rounded down.
 * At today's prices the totals add up to at most cap ÷ (1 + headroom); if
 * every price rises by the headroom, to at most the cap.
 */
export function sizeTotals(input: BudgetInput): TokenTotal[] {
  validate(input);
  const headroom = BPS + BigInt(input.headroomBps);
  return input.tokens.map((t) => ({
    mint: t.mint,
    total:
      (input.capMinor * BigInt(t.shareBps) * 10n ** BigInt(t.decimals)) / (headroom * t.priceMinor),
  }));
}
