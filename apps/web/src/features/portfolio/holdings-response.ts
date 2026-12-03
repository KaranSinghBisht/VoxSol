import type { CurrencyCode } from './currencies';
import type { DecimalString, Holdings, TokenHolding } from './holdings';
import { isKnownToken } from './tokens';

const DECIMAL = /^\d+(\.\d+)?$/;

/**
 * The holdings in a GET /api/portfolio body, or null when the body isn't
 * holdings in the currency asked for. The server is ours, but a body it
 * didn't mean to send (a proxy's error page, a deploy mid-change) should
 * show the error state, not break the page.
 */
export function readHoldingsResponse(body: unknown, currency: CurrencyCode): Holdings | null {
  if (!isRecord(body) || body.currency !== currency) return null;
  const { fxDate, total, change24hPct, partial, pricesUnavailable } = body;
  if (typeof fxDate !== 'string' && fxDate !== null) return null;
  if (typeof partial !== 'boolean' || typeof pricesUnavailable !== 'boolean') return null;
  if (!isNumberOrNull(total) || !isNumberOrNull(change24hPct)) return null;
  const tokens = readTokens(body.tokens);
  if (tokens === null) return null;
  return { currency, fxDate, total, change24hPct, partial, pricesUnavailable, tokens };
}

/**
 * When the balances in a GET /api/portfolio body were read from the chain,
 * in milliseconds since the epoch, or null when the body doesn't say.
 */
export function readAsOf(body: unknown): number | null {
  if (!isRecord(body) || typeof body.asOf !== 'string') return null;
  const time = Date.parse(body.asOf);
  return Number.isFinite(time) ? time : null;
}

function readTokens(value: unknown): TokenHolding[] | null {
  if (!Array.isArray(value)) return null;
  const items: readonly unknown[] = value;
  const tokens: TokenHolding[] = [];
  for (const item of items) {
    const token = readToken(item);
    if (token === null) return null;
    tokens.push(token);
  }
  return tokens;
}

function readToken(item: unknown): TokenHolding | null {
  if (!isRecord(item)) return null;
  const { symbol, amount, price, value, change24hPct } = item;
  if (typeof symbol !== 'string' || !isKnownToken(symbol)) return null;
  if (typeof amount !== 'string' || !isDecimalString(amount)) return null;
  if (!isNumberOrNull(price) || !isNumberOrNull(value) || !isNumberOrNull(change24hPct)) {
    return null;
  }
  return { symbol, amount, price, value, change24hPct };
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNumberOrNull(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isFinite(value));
}

function isDecimalString(value: string): value is DecimalString {
  return DECIMAL.test(value);
}
