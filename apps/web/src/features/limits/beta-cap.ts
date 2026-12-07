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
 * ("value_unknown") until they return. The rate table already serves a stale
 * copy for up to 72 hours (portfolio/server/fx.ts).
 */
export const BETA_CAP_INR = 10_000;

const PAISE_PER_RUPEE = 100n;
const BETA_CAP_PAISE = BigInt(BETA_CAP_INR) * PAISE_PER_RUPEE;

export interface PriceBand {
  readonly min: number;
  readonly max: number;
}

/**
 * Prices a working feed gives, in US dollars per token. A price outside its
 * band means a broken feed, and a broken feed must not switch the cap off by
 * pricing a token near zero, so the value is "unknown" and refused. SOL was
 * $73.24 on 1 Dec 2026. Adding a beta token fails to compile until it has a
 * band here.
 */
export const PRICE_BANDS: Readonly<Record<TokenSymbol, PriceBand>> = Object.freeze({
  SOL: { min: 1, max: 100_000 },
  USDC: { min: 0.9, max: 1.1 },
  USDT: { min: 0.9, max: 1.1 },
});

/** Rupees per US dollar a working rate table gives: 92.50 on 1 Dec 2026. */
export const INR_PER_USD_BAND: PriceBand = Object.freeze({ min: 50, max: 200 });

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
 * when the price or the rate is missing or outside its band, or the amount
 * is not a u64.
 */
export function valueInPaise({ symbol, baseUnits, usdPrice, inrPerUsd }: Valuation): bigint | null {
  if (baseUnits < 0n || baseUnits > U64_MAX) return null;
  if (!inBand(usdPrice, PRICE_BANDS[symbol]) || !inBand(inrPerUsd, INR_PER_USD_BAND)) return null;
  const nanoUsd = BigInt(Math.round(usdPrice * NANO_USD_PER_USD));
  const microInr = BigInt(Math.round(inrPerUsd * MICRO_INR_PER_INR));
  const numerator = baseUnits * nanoUsd * microInr * PAISE_PER_RUPEE;
  const denominator = 10n ** BigInt(TOKENS[symbol].decimals) * PRICE_AND_RATE_SCALE;
  return (numerator + denominator / 2n) / denominator;
}

function inBand(value: number | null, band: PriceBand): value is number {
  return value !== null && Number.isFinite(value) && value >= band.min && value <= band.max;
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
