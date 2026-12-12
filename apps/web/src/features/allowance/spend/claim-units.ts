import { resolveBaseUnits } from '@voxsol/intents/base-units';
import { TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';
import { PRICE_BANDS } from '@/features/limits/beta-cap';
import { solLamportsForPaise, type SolPricePair } from './sol-amount';

/** The rupee-per-dollar band the screen already uses for USDC and USDT. */
const QUOTE_LOW = 88;
const QUOTE_HIGH = 102;
const NANO = 1_000_000_000n;
const MICRO = 1_000_000n;
const SCALE = 10n ** 15n;
const MINOR = 100n;

/** The ask the claim is checked against. Swaps use the token being sold. */
export interface ClaimShape {
  readonly kind: 'send' | 'swap';
  readonly amount: string;
  readonly unit: 'token' | 'inr' | 'usd';
  readonly token: TokenSymbol | null;
  readonly from: TokenSymbol | null;
}

function symbolOf(ask: ClaimShape): TokenSymbol | null {
  return ask.kind === 'swap' ? ask.from : ask.token;
}

function minor(amount: string): bigint | null {
  const parsed = resolveBaseUnits(amount, 2);
  return parsed.ok && parsed.baseUnits > 0n ? parsed.baseUnits : null;
}

function nanos(value: number): bigint {
  return BigInt(Math.round(value * 1_000_000_000));
}

function stableBand(symbol: TokenSymbol): { low: bigint; high: bigint } | null {
  if (symbol !== 'USDC' && symbol !== 'USDT') return null;
  return { low: nanos(PRICE_BANDS[symbol].min), high: nanos(PRICE_BANDS[symbol].max) };
}

function inSpan(baseUnits: bigint, low: bigint, high: bigint): boolean {
  return baseUnits >= low && baseUnits <= high && baseUnits > 0n;
}

function tokenExact(amount: string, symbol: TokenSymbol, baseUnits: bigint): boolean {
  const exact = resolveBaseUnits(amount, TOKENS[symbol].decimals);
  return exact.ok && exact.baseUnits === baseUnits && baseUnits > 0n;
}

function stableInr(amount: string, symbol: TokenSymbol, baseUnits: bigint): boolean {
  const paise = minor(amount);
  const band = stableBand(symbol);
  if (paise === null || band === null) return false;
  const per = 10n ** BigInt(TOKENS[symbol].decimals);
  const numerator = paise * SCALE * per;
  const low = numerator / (band.high * BigInt(QUOTE_HIGH) * MICRO * MINOR);
  const high = numerator / (band.low * BigInt(QUOTE_LOW) * MICRO * MINOR);
  return inSpan(baseUnits, low, high);
}

function stableUsd(amount: string, symbol: TokenSymbol, baseUnits: bigint): boolean {
  const cents = minor(amount);
  const band = stableBand(symbol);
  if (cents === null || band === null) return false;
  const per = 10n ** BigInt(TOKENS[symbol].decimals);
  const numerator = cents * NANO * per;
  const low = numerator / (band.high * MINOR);
  const high = numerator / (band.low * MINOR);
  return inSpan(baseUnits, low, high);
}

function solRupees(amount: string, baseUnits: bigint, sol: SolPricePair | null): boolean {
  if (sol === null) return false;
  const paise = minor(amount);
  if (paise === null) return false;
  return solLamportsForPaise(paise, sol) === baseUnits;
}

/**
 * True when `baseUnits` is what the screen could have settled for this ask.
 * A token amount must match exactly. USDC and USDT in rupees must sit in the
 * rectangle of the dollar price band and ₹88–₹102 per dollar. Dollars use
 * only the dollar price band. SOL in rupees must match the pinned pair.
 * A dollar amount of SOL is refused.
 */
export function unitsMatchClaim(
  ask: ClaimShape,
  baseUnits: bigint,
  sol: SolPricePair | null,
): boolean {
  const symbol = symbolOf(ask);
  if (symbol === null || baseUnits <= 0n) return false;
  if (ask.unit === 'token') return tokenExact(ask.amount, symbol, baseUnits);
  if (symbol === 'SOL') return ask.unit === 'inr' && solRupees(ask.amount, baseUnits, sol);
  if (ask.unit === 'inr') return stableInr(ask.amount, symbol, baseUnits);
  return stableUsd(ask.amount, symbol, baseUnits);
}
