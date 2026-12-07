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
 * so a missing price or rate refuses the transaction ("value_unknown") until
 * they return. The rate table already serves a stale copy for up to 72 hours
 * (portfolio/server/fx.ts), so in practice only a Jupiter outage does this.
 */
export const BETA_CAP_INR = 10_000;

/** Paise per rupee: values are compared in whole paise, as the screen shows them. */
const PAISE_PER_RUPEE = 100;

export type CapVerdict =
  | { readonly ok: true; readonly valueInr: number }
  | {
      readonly ok: false;
      readonly reason: 'over_cap';
      readonly valueInr: number;
      readonly capInr: number;
    }
  | { readonly ok: false; readonly reason: 'value_unknown' };

/**
 * Whether a transaction worth `valueInr` rupees fits under the beta cap.
 * Exactly ₹10,000 fits. The value is rounded to the paisa first, so a value
 * the screen shows as ₹10,000.00 is never refused over a floating-point
 * remainder. Null, NaN, infinite or negative values are "value_unknown".
 */
export function checkBetaCap(valueInr: number | null, capInr: number = BETA_CAP_INR): CapVerdict {
  if (valueInr === null || !Number.isFinite(valueInr) || valueInr < 0) {
    return { ok: false, reason: 'value_unknown' };
  }
  if (Math.round(valueInr * PAISE_PER_RUPEE) <= capInr * PAISE_PER_RUPEE) {
    return { ok: true, valueInr };
  }
  return { ok: false, reason: 'over_cap', valueInr, capInr };
}

export interface Valuation {
  /** The exact amount, as a decimal string such as "1.5". */
  readonly amount: string;
  /** One token in US dollars, or null without a price. */
  readonly usdPrice: number | null;
  /** Rupees per US dollar, or null without a rate. */
  readonly inrPerUsd: number | null;
}

/** An amount's value in rupees, or null when the price or the rate is missing or not a positive number. */
export function valueInInr({ amount, usdPrice, inrPerUsd }: Valuation): number | null {
  if (!isPositive(usdPrice) || !isPositive(inrPerUsd)) return null;
  const tokens = Number(amount);
  return Number.isFinite(tokens) && tokens >= 0 ? tokens * usdPrice * inrPerUsd : null;
}

function isPositive(value: number | null): value is number {
  return value !== null && Number.isFinite(value) && value > 0;
}
