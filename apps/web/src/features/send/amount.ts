import type { Amount } from '@voxsol/intents';
import { resolveBaseUnits, U64_MAX } from '@voxsol/intents/base-units';
import { tokenForMint, TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';
import type { Valuation } from '@voxsol/spoken-preview';
import {
  INR_PER_USD_BAND,
  PRICE_BANDS,
  usableUnderBand,
  valueInPaise,
} from '@/features/limits/beta-cap';

/**
 * Amounts in a send, shared by the server (which plans the send) and the
 * browser (which checks the server's figure). Integers only: a rupee or
 * dollar amount is read to the paisa or cent, prices and rates to fixed
 * fractions, and the token amount is rounded down, so the send is never
 * worth more than the user asked for. Prices go through the same bands the
 * beta cap uses (limits/beta-cap.ts), so a feed that is plainly broken
 * gives no amount at all.
 */

/** US dollars per whole token, and rupees per US dollar: null where none is known. */
export interface PriceSnapshot {
  readonly usdPrices: Readonly<Record<TokenSymbol, number | null>>;
  readonly inrPerUsd: number | null;
}

/** No prices at all: enough for an amount typed in the token itself. */
export const NO_PRICES: PriceSnapshot = Object.freeze({
  usdPrices: Object.freeze({ SOL: null, USDC: null, USDT: null }),
  inrPerUsd: null,
});

export type ResolvedAmount =
  | { readonly ok: true; readonly baseUnits: bigint }
  | { readonly ok: false; readonly reason: 'amount_invalid' | 'value_unknown' };

const NANO_PER_UNIT = 1_000_000_000;
const MICRO_PER_UNIT = 1_000_000;
/** Nano-dollars times micro-rupees: the scale of a price multiplied by a rate. */
const PRICE_AND_RATE_SCALE = 10n ** 15n;
/** Paise per rupee and cents per dollar. */
const MINOR_PER_MAJOR = 100n;
const CURRENCY_DECIMALS = 2;

const INVALID: ResolvedAmount = { ok: false, reason: 'amount_invalid' };
const UNKNOWN: ResolvedAmount = { ok: false, reason: 'value_unknown' };

function fit(baseUnits: bigint): ResolvedAmount {
  return baseUnits > 0n && baseUnits <= U64_MAX ? { ok: true, baseUnits } : INVALID;
}

/**
 * The exact base units of `token` that `amount` stands for. A token amount
 * is exact or `amount_invalid` (zero, finer than one base unit, above the
 * u64 maximum). Rupees and dollars are read to two decimals and converted
 * at the token's price (and the rupee rate), rounded down; no usable price
 * or rate is `value_unknown`, and an amount worth less than one base unit
 * is `amount_invalid`.
 */
export function resolveSendAmount(
  amount: Amount,
  token: TokenSymbol,
  prices: PriceSnapshot,
): ResolvedAmount {
  const decimals = TOKENS[token].decimals;
  if (amount.unit === 'token') {
    const exact = resolveBaseUnits(amount.value, decimals);
    return exact.ok ? fit(exact.baseUnits) : INVALID;
  }
  const minor = resolveBaseUnits(amount.value, CURRENCY_DECIMALS);
  if (!minor.ok) return INVALID;
  const price = usableUnderBand(prices.usdPrices[token], PRICE_BANDS[token]);
  if (price === null) return UNKNOWN;
  const nanoUsd = BigInt(Math.round(price * NANO_PER_UNIT));
  const perToken = 10n ** BigInt(decimals);
  if (amount.unit === 'usd') {
    return fit((minor.baseUnits * BigInt(NANO_PER_UNIT) * perToken) / (nanoUsd * MINOR_PER_MAJOR));
  }
  const rate = usableUnderBand(prices.inrPerUsd, INR_PER_USD_BAND);
  if (rate === null) return UNKNOWN;
  const microInr = BigInt(Math.round(rate * MICRO_PER_UNIT));
  const numerator = minor.baseUnits * PRICE_AND_RATE_SCALE * perToken;
  return fit(numerator / (nanoUsd * microInr * MINOR_PER_MAJOR));
}

/** What `baseUnits` of `token` are worth in paise, under the cap's rule, or null. */
export function paiseOf(
  token: TokenSymbol,
  baseUnits: bigint,
  prices: PriceSnapshot,
): bigint | null {
  return valueInPaise({
    symbol: token,
    baseUnits,
    usdPrice: prices.usdPrices[token],
    inrPerUsd: prices.inrPerUsd,
  });
}

/** Paise as rupees with two decimals: 1850000n gives "18500.00". */
export function rupeesText(paise: bigint): string {
  const whole = paise / MINOR_PER_MAJOR;
  const rest = paise % MINOR_PER_MAJOR;
  return `${whole.toString()}.${rest.toString().padStart(2, '0')}`;
}

/**
 * The preview's "about" value of an amount of a registry mint, in rupees,
 * or null without a usable price: the preview then says "price unavailable".
 */
export function valuationOf(
  mint: string,
  baseUnits: bigint,
  prices: PriceSnapshot,
): Valuation | null {
  const token = tokenForMint(mint);
  if (token === null) return null;
  const paise = paiseOf(token, baseUnits, prices);
  return paise === null ? null : { amount: Number(paise) / 100, currency: 'INR' };
}
