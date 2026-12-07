import { U64_MAX } from '@voxsol/intents/base-units';
import { TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';

/**
 * The beta's cap on one transaction from the main wallet, enforced in the
 * app (PLAN.md section 3, "Beta caps"). It is in rupees for every user; the
 * AI allowance has its own caps, enforced on chain.
 *
 * What is capped:
 * - A send: the value of the tokens sent.
 * - A swap: the value of what leaves the wallet, the exact input the user
 *   approves. The output is only an "at least" amount and is worth less after
 *   Jupiter's fee and the price move, so the input is the larger, exact figure.
 * - Not counted: the network fee and any token account rent, which are a few
 *   rupees at most and paid in SOL.
 *
 * Values come from the same sources as the portfolio and the preview: the
 * token's USD price from Jupiter Price V3, times the European Central Bank's
 * USD to INR rate from Frankfurter. Unlike the portfolio, which still shows
 * balances when prices are missing, the cap can't be checked without a value,
 * so a missing or implausible price or rate refuses the transaction
 * ("value_unknown") until they return. A stablecoin priced below its band is
 * valued at the band's floor instead (PRICE_BANDS), so a depeg doesn't trap it. The rate table already serves a stale
 * copy for up to 72 hours (portfolio/server/fx.ts).
 */
export const BETA_CAP_INR = 10_000;

const PAISE_PER_RUPEE = 100n;
const BETA_CAP_PAISE = BigInt(BETA_CAP_INR) * PAISE_PER_RUPEE;

export interface PriceBand {
  readonly min: number;
  /** Above this the feed is broken: the value is unknown, and refused. */
  readonly max: number;
  /**
   * What a price under `min` means:
   * - floor: the token can really trade that low (a stablecoin losing its
   *   peg, as USDC did to $0.87 in March 2023), so it is valued at `min`.
   *   That only makes the cap stricter, and the token can still be sent out.
   * - refuse: a price that low means a broken feed. Valuing at `min` could
   *   understate the token many times over (SOL at $1 when it trades at
   *   $73) and let far more than the cap through, so the value is unknown.
   */
  readonly belowMin: 'floor' | 'refuse';
}

/**
 * Prices a working feed gives, in US dollars per token. Zero, negative and
 * non-finite prices are always unknown. SOL was $73.24 on 1 Dec 2026. Adding
 * a beta token fails to compile until it has a band here; wrapped BTC would
 * take a band of its own with `belowMin: 'refuse'`.
 */
export const PRICE_BANDS: Readonly<Record<TokenSymbol, PriceBand>> = Object.freeze({
  SOL: { min: 1, max: 100_000, belowMin: 'refuse' },
  USDC: { min: 0.9, max: 1.1, belowMin: 'floor' },
  USDT: { min: 0.9, max: 1.1, belowMin: 'floor' },
});

/**
 * Rupees per US dollar a working rate table gives: 92.50 on 1 Dec 2026. A
 * rate too low would understate every value, so it is refused.
 */
export const INR_PER_USD_BAND: PriceBand = Object.freeze({
  min: 50,
  max: 200,
  belowMin: 'refuse',
});

/** Prices and rates are taken to these fractions, so the arithmetic after that is exact. */
const NANO_USD_PER_USD = 1_000_000_000;
const MICRO_INR_PER_INR = 1_000_000;
const PRICE_AND_RATE_SCALE = 10n ** 15n;

export interface Valuation {
  readonly symbol: TokenSymbol;
  /** The exact amount in the token's base units (lamports for SOL), as the intent resolved it. */
  readonly baseUnits: bigint;
  /** One token in US dollars, or null without a price. */
  readonly usdPrice: number | null;
  /** Rupees per US dollar, or null without a rate. */
  readonly inrPerUsd: number | null;
}

/**
 * The amount's value in whole paise, rounded half up as the screen shows
 * it, computed with integers from the token's decimals in the registry. Null
 * when the price or the rate is missing or unusable under its band, or the
 * amount is not a u64.
 */
export function valueInPaise({ symbol, baseUnits, usdPrice, inrPerUsd }: Valuation): bigint | null {
  if (baseUnits < 0n || baseUnits > U64_MAX) return null;
  const price = usableUnderBand(usdPrice, PRICE_BANDS[symbol]);
  const rate = usableUnderBand(inrPerUsd, INR_PER_USD_BAND);
  if (price === null || rate === null) return null;
  const nanoUsd = BigInt(Math.round(price * NANO_USD_PER_USD));
  const microInr = BigInt(Math.round(rate * MICRO_INR_PER_INR));
  const numerator = baseUnits * nanoUsd * microInr * PAISE_PER_RUPEE;
  const denominator = 10n ** BigInt(TOKENS[symbol].decimals) * PRICE_AND_RATE_SCALE;
  return (numerator + denominator / 2n) / denominator;
}

/**
 * The value to use under `band`: itself inside it, `min` below it if the
 * band says so, else null. Exported so an amount typed in rupees or dollars
 * is converted under exactly the rule the cap values it with.
 */
export function usableUnderBand(value: number | null, band: PriceBand): number | null {
  if (value === null || !Number.isFinite(value) || value <= 0 || value > band.max) return null;
  if (value >= band.min) return value;
  return band.belowMin === 'floor' ? band.min : null;
}

export type CapVerdict =
  | { readonly ok: true; readonly valuePaise: bigint }
  | {
      readonly ok: false;
      readonly reason: 'over_cap';
      readonly valuePaise: bigint;
      readonly capPaise: bigint;
    }
  | { readonly ok: false; readonly reason: 'value_unknown' };

/** Whether a transaction worth `valuePaise` fits under the beta cap. Exactly ₹10,000 fits. */
export function checkBetaCap(valuePaise: bigint | null): CapVerdict {
  if (valuePaise === null || valuePaise < 0n) return { ok: false, reason: 'value_unknown' };
  if (valuePaise <= BETA_CAP_PAISE) return { ok: true, valuePaise };
  return { ok: false, reason: 'over_cap', valuePaise, capPaise: BETA_CAP_PAISE };
}

/** The cap check for an amount of a token: valueInPaise, then checkBetaCap. */
export function checkTransactionCap(valuation: Valuation): CapVerdict {
  return checkBetaCap(valueInPaise(valuation));
}
