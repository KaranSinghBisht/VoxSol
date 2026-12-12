import { resolveBaseUnits } from '@voxsol/intents/base-units';
import { TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';
import type { Holdings } from '@/features/portfolio/holdings';
import { NO_PRICES, resolveSendAmount, type PriceSnapshot } from '@/features/send/amount';
import type { AmountUnit } from '@/features/send/form-choice';
import { quoteInBand } from '../sizing';
import { quoteFromHoldings } from '../setup/quote';
import { solLamportsForPaise, type SolPricePair } from './sol-amount';

const MINOR = 2;

/**
 * Base units for a form amount. A SOL rupee amount needs both prices.
 * A dollar amount of SOL has no second source here, so it is refused.
 * One portfolio price is enough for USDC and USDT.
 */
export function spendBaseUnits(
  token: TokenSymbol,
  value: string,
  unit: AmountUnit,
  prices: PriceSnapshot | null,
  sol: SolPricePair | null,
): bigint | null {
  const trimmed = value.trim();
  if (trimmed === '') return null;
  if (unit === 'token') return tokenUnits(trimmed, TOKENS[token].decimals);
  if (token === 'SOL') return unit === 'inr' ? solRupees(trimmed, sol) : null;
  if (prices === null) return null;
  const resolved = resolveSendAmount({ value: trimmed, unit }, token, prices);
  return resolved.ok ? resolved.baseUnits : null;
}

function tokenUnits(value: string, decimals: number): bigint | null {
  const exact = resolveBaseUnits(value, decimals);
  return exact.ok && exact.baseUnits > 0n ? exact.baseUnits : null;
}

function solRupees(value: string, sol: SolPricePair | null): bigint | null {
  if (sol === null) return null;
  const paise = resolveBaseUnits(value, MINOR);
  if (!paise.ok || paise.baseUnits <= 0n) return null;
  return solLamportsForPaise(paise.baseUnits, sol);
}

/** USD prices for one stable token, from the portfolio the page already shows. */
export function pricesFromHoldings(holdings: Holdings, token: TokenSymbol): PriceSnapshot | null {
  const row = holdings.tokens.find((item) => item.symbol === token);
  if (row === undefined || row.price === null || !Number.isFinite(row.price) || row.price <= 0) {
    return null;
  }
  if (holdings.currency === 'USD') return snapshot(token, row.price, null);
  if (holdings.currency !== 'INR') return null;
  const quote = quoteFromHoldings(holdings);
  if (quote === null || !quoteInBand(quote)) return null;
  return snapshot(token, row.price / quote, quote);
}

function snapshot(token: TokenSymbol, usd: number, inrPerUsd: number | null): PriceSnapshot {
  return {
    usdPrices: { ...NO_PRICES.usdPrices, [token]: usd },
    inrPerUsd,
  };
}
