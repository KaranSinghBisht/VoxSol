// What the allowance may hold, sized so a wrong price still leaves it under
// ₹2,000. A higher price makes a smaller total, so the quote is taken at the
// top of its band and SOL at the higher of Pyth plus its confidence and the
// portfolio's own dollar price. The two must agree within 15%.

import type { Address } from '@solana/kit';
import { sizeTotals, type BudgetToken, type TokenTotal } from '@voxsol/allowance';
import { MAX_CONFIDENCE_BPS, solPricesAgree } from '@/features/chain/sol-usd-oracle';
import { ALLOWANCE_TOKENS, type AllowanceToken } from './constants';

/** ₹2,000, in paise. */
export const CAP_PAISE = 200_000n;
/** A later price rise the totals must still survive, in basis points. */
export const HEADROOM_BPS = 2_500;
/** One day at 213 ms a slot: 24 * 60 * 60 * 1000 / 213, the slots the window uses. */
export const WINDOW_SLOTS = 405_634n;
/** Lamports left with the device key for its own fees. Stop sends them home before the key is deleted. */
export const DEVICE_FLOAT_LAMPORTS = 10_000_000n;

const QUOTE_LOW = 88;
const QUOTE_HIGH = 102;
/** Inside the band the totals are sized at this many rupees per dollar, never at the quote. */
const SIZE_AT = 102n;
const PAISE = 100n;
/** Pyth's SOL/USD price is a mantissa of 10^-8 dollars. */
const DOLLAR_SCALE = 100_000_000n;
const SHARE = 10_000n;

const TRADE_BPS = { SOL: 3_000, USDC: 2_500, USDT: 1_500 } as const;
const PAY_BPS = { USDC: 2_000, USDT: 1_000 } as const;

export interface SolFeed {
  readonly price: bigint;
  readonly conf: bigint;
  /** The portfolio's SOL price, in the same 1e-8 dollar units as Pyth. */
  readonly portfolio: bigint;
}

export interface SizedToken {
  readonly symbol: 'SOL' | 'USDC' | 'USDT';
  readonly mint: Address;
  readonly decimals: number;
  readonly priceMinor: bigint;
  readonly tradeTotal: bigint;
  readonly payTotal: bigint;
  /** Trade total plus pay total: the most that can be put in of this token. */
  readonly ceiling: bigint;
}

export interface SizedAllowance {
  readonly trade: readonly BudgetToken[];
  readonly pay: readonly BudgetToken[];
  readonly tradeTotals: readonly TokenTotal[];
  readonly payTotals: readonly TokenTotal[];
  readonly tokens: readonly SizedToken[];
}

export type Sized =
  | { readonly ok: true; readonly value: SizedAllowance }
  | { readonly ok: false; readonly code: 'value_unknown' };

function token(symbol: SizedToken['symbol']): AllowanceToken {
  const found = ALLOWANCE_TOKENS.find((item) => item.symbol === symbol);
  if (found === undefined) throw new Error('missing allowance token');
  return found;
}

function quoteOk(quote: number): boolean {
  return Number.isFinite(quote) && quote >= QUOTE_LOW && quote <= QUOTE_HIGH;
}

/** The rupee-per-dollar band setup sizes from. A quote outside ₹88–₹102 is refused. */
export function quoteInBand(quote: number): boolean {
  return quoteOk(quote);
}

/** Paise per whole SOL at the higher agreed price, rounded up. A gap past 15% is refused. */
function solPaise(feed: SolFeed): bigint | null {
  const mantissa = agreedMantissa(feed);
  if (mantissa === null) return null;
  const numerator = mantissa * SIZE_AT * PAISE;
  return (numerator + DOLLAR_SCALE - 1n) / DOLLAR_SCALE;
}

/** The higher of Pyth plus confidence and the portfolio price, or null when they disagree. */
function agreedMantissa(feed: SolFeed): bigint | null {
  if (feed.price <= 0n || feed.conf < 0n) return null;
  const pyth = feed.price + feed.conf;
  if (!solPricesAgree(pyth, feed.portfolio)) return null;
  return pyth > feed.portfolio ? pyth : feed.portfolio;
}

function budget(symbol: SizedToken['symbol'], shareBps: number, priceMinor: bigint): BudgetToken {
  const row = token(symbol);
  return { mint: row.mint, decimals: row.decimals, priceMinor, shareBps };
}

function totalOf(list: readonly TokenTotal[], mint: Address): bigint {
  return list.find((item) => item.mint === mint)?.total ?? 0n;
}

function sizedToken(
  symbol: SizedToken['symbol'],
  priceMinor: bigint,
  tradeTotals: readonly TokenTotal[],
  payTotals: readonly TokenTotal[],
): SizedToken {
  const row = token(symbol);
  const tradeTotal = totalOf(tradeTotals, row.mint);
  const payTotal = totalOf(payTotals, row.mint);
  return {
    symbol,
    mint: row.mint,
    decimals: row.decimals,
    priceMinor,
    tradeTotal,
    payTotal,
    ceiling: tradeTotal + payTotal,
  };
}

/**
 * Rupees per dollar outside 88 to 102, or two SOL prices that disagree,
 * refuses. Inside the band, stables are priced at 102 rupees and SOL at
 * the higher of Pyth plus confidence and the portfolio price. `pay` is
 * false when the user chose nobody.
 */
export function sizeAllowance(quote: number, sol: SolFeed, pay: boolean): Sized {
  if (!quoteOk(quote)) return { ok: false, code: 'value_unknown' };
  const solPrice = solPaise(sol);
  if (solPrice === null || solPrice <= 0n) return { ok: false, code: 'value_unknown' };
  const stable = SIZE_AT * PAISE;
  const trade = [
    budget('SOL', TRADE_BPS.SOL, solPrice),
    budget('USDC', TRADE_BPS.USDC, stable),
    budget('USDT', TRADE_BPS.USDT, stable),
  ];
  const payTokens = pay
    ? [budget('USDC', PAY_BPS.USDC, stable), budget('USDT', PAY_BPS.USDT, stable)]
    : [];
  return sizedFrom(trade, payTokens, solPrice, stable);
}

function sizedFrom(
  trade: BudgetToken[],
  payTokens: BudgetToken[],
  solPrice: bigint,
  stable: bigint,
): Sized {
  let totals: TokenTotal[];
  try {
    totals = sizeTotals({
      capMinor: CAP_PAISE,
      headroomBps: HEADROOM_BPS,
      tokens: [...trade, ...payTokens],
    });
  } catch (error: unknown) {
    if (error instanceof RangeError) return { ok: false, code: 'value_unknown' };
    throw error;
  }
  const tradeTotals = totals.slice(0, trade.length);
  const payTotals = totals.slice(trade.length);
  const tokens = [
    sizedToken('SOL', solPrice, tradeTotals, payTotals),
    sizedToken('USDC', stable, tradeTotals, payTotals),
    sizedToken('USDT', stable, tradeTotals, payTotals),
  ];
  return { ok: true, value: { trade, pay: payTokens, tradeTotals, payTotals, tokens } };
}

/**
 * What the allowance would be worth, in paise, if both conservative guesses
 * were skipped and prices then rose by the headroom. The guesses that shrink
 * the totals are the rupee rate at 102 rather than a quote as low as 88, and
 * SOL at price plus confidence rather than price alone. Confidence is at most
 * MAX_CONFIDENCE_BPS of the price. Stables are 7,000 of the 10,000 shares
 * (trade and pay together) and SOL is the other 3,000. Skipping the guesses
 * multiplies those shares by 102/88, and SOL again by
 * (10,000 + MAX_CONFIDENCE_BPS) / 10,000. At the prices actually used, the
 * same rise stays within CAP_PAISE, because sizeTotals already divides by
 * the headroom.
 */
export function worstCasePaise(): bigint {
  const low = BigInt(QUOTE_LOW);
  const conf = SHARE + MAX_CONFIDENCE_BPS;
  const stables = (CAP_PAISE * 7_000n * SIZE_AT) / (SHARE * low);
  const sol = (CAP_PAISE * 3_000n * SIZE_AT * conf) / (SHARE * low * SHARE);
  return stables + sol;
}

/** A contact's daily amount: the token's pay total split evenly, the remainder to the first. */
export function splitEvenly(total: bigint, count: number): readonly bigint[] {
  if (!Number.isInteger(count) || count < 1 || total < 0n) return [];
  const each = total / BigInt(count);
  const extra = total % BigInt(count);
  const shares: bigint[] = [];
  for (let index = 0; index < count; index += 1) {
    shares.push(index === 0 ? each + extra : each);
  }
  return shares;
}
