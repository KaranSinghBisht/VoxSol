import { TOKEN_SYMBOLS, type TokenSymbol } from '@voxsol/intents';
import type { CurrencyCode } from './currencies';
import { TOKENS } from './tokens';

/** One SPL token account: its mint and its balance in base units. */
export interface TokenAccountBalance {
  readonly mint: string;
  readonly amount: bigint;
}

/** A wallet's balances as the chain reports them. */
export interface WalletBalances {
  /** The native SOL balance. */
  readonly lamports: bigint;
  /** Every token account the wallet owns under the classic Token program. */
  readonly tokenAccounts: readonly TokenAccountBalance[];
}

/** What a user has, as the chain reports it: in their wallet, and in their AI allowance. */
export interface UserBalances {
  readonly wallet: WalletBalances;
  /** Null when there is nothing in one, and `unavailable` when the chain didn't say. */
  readonly allowance: WalletBalances | null | 'unavailable';
  /**
   * When the chain was read, in milliseconds since the epoch. The cache sets
   * it (sources.ts), so balances it reuses keep their real age.
   */
  readonly fetchedAt?: number;
}

export interface UsdPrice {
  readonly usdPrice: number;
  /** The price change over 24 hours, in percent, if known. */
  readonly change24hPct: number | null;
}

/** Prices by mint. A mint without a price is absent. */
export type UsdPrices = ReadonlyMap<string, UsdPrice>;

export interface FxQuote {
  readonly currency: CurrencyCode;
  /** Units of the currency per US dollar. */
  readonly rate: number;
  /** The reference date of the rate, YYYY-MM-DD; null for USD, which needs no rate. */
  readonly date: string | null;
}

/** What values a wallet: USD prices, and the rate into the chosen currency. */
interface Valuation {
  readonly prices: UsdPrices;
  readonly fx: FxQuote;
}

/** A non-negative decimal number written out in full, such as "1.5" or "0". */
export type DecimalString = `${number}`;

export interface TokenHolding {
  readonly symbol: TokenSymbol;
  /** The exact balance. */
  readonly amount: DecimalString;
  /** One token in the chosen currency, or null without a price. */
  readonly price: number | null;
  /** The balance in the chosen currency, or null without a price. */
  readonly value: number | null;
  /** The price change over 24 hours, in percent; null when unknown. */
  readonly change24hPct: number | null;
}

/**
 * What the user's AI allowance holds. It counts in the total, and is kept
 * apart from `tokens`, which are what the wallet itself can send.
 */
export type AllowanceHoldings =
  | { readonly state: 'none' }
  /** The chain didn't say, so the total leaves it out, and the screen says so. */
  | { readonly state: 'unavailable' }
  | {
      readonly state: 'held';
      /** Its priced tokens in the chosen currency, or null when none has a price. */
      readonly value: number | null;
      readonly tokens: readonly TokenHolding[];
    };

/** What a user has, valued. The total and its change cover the wallet and the AI allowance together. */
export interface Holdings {
  readonly currency: CurrencyCode;
  /** The exchange rate's reference date; null when no rate was used (USD, or no prices). */
  readonly fxDate: string | null;
  /** Priced tokens only: 0 when nothing is held, null if nothing held has a price. */
  readonly total: number | null;
  /**
   * The value change of what is held now over 24 hours, in percent. Null
   * when unknown: when nothing is held, and whenever a held, priced token
   * has no 24-hour change of its own.
   */
  readonly change24hPct: number | null;
  /** True when the total leaves out a token that is held but has no price. */
  readonly partial: boolean;
  /** True when prices or exchange rates couldn't be fetched: amounts only, no values. */
  readonly pricesUnavailable: boolean;
  /** The wallet's own tokens: SOL always; others only when held. */
  readonly tokens: readonly TokenHolding[];
  readonly allowance: AllowanceHoldings;
}

/** Mint to token. SOL's registry mint is wrapped SOL, so wrapped SOL counts as SOL. */
const SYMBOL_BY_MINT: ReadonlyMap<string, TokenSymbol> = new Map(
  TOKEN_SYMBOLS.map((symbol) => [TOKENS[symbol].mint, symbol]),
);

/**
 * A user's holdings, valued in one currency. Amounts are summed as bigint
 * and reported as exact decimal strings; only values use floating point.
 * Tokens outside the registry are ignored.
 */
export function buildHoldings(balances: UserBalances, prices: UsdPrices, fx: FxQuote): Holdings {
  return assemble(balances, fx.currency, { prices, fx });
}

/**
 * A user's holdings when prices or exchange rates are unavailable: the
 * exact amounts, with every price and value null and `pricesUnavailable`
 * set, so the balances still show.
 */
export function buildUnpricedHoldings(balances: UserBalances, currency: CurrencyCode): Holdings {
  return assemble(balances, currency, null);
}

/** Every supported token with its amount and value, in the registry's order. */
function valued(balances: WalletBalances, valuation: Valuation | null): readonly TokenHolding[] {
  const raw = rawAmounts(balances);
  return TOKEN_SYMBOLS.map((symbol) => holding(symbol, raw.get(symbol) ?? 0n, valuation));
}

function isHeld(token: TokenHolding): boolean {
  return token.amount !== '0';
}

function allowanceHoldings(
  balances: UserBalances['allowance'],
  valuation: Valuation | null,
): AllowanceHoldings {
  if (balances === 'unavailable') return { state: 'unavailable' };
  const tokens = balances === null ? [] : valued(balances, valuation).filter(isHeld);
  if (tokens.length === 0) return { state: 'none' };
  return { state: 'held', value: totalValue(tokens), tokens };
}

function assemble(
  balances: UserBalances,
  currency: CurrencyCode,
  valuation: Valuation | null,
): Holdings {
  const all = valued(balances.wallet, valuation);
  const tokens = all.filter((token) => token.symbol === 'SOL' || isHeld(token));
  const allowance = allowanceHoldings(balances.allowance, valuation);
  const held = [...tokens.filter(isHeld), ...(allowance.state === 'held' ? allowance.tokens : [])];
  return {
    currency,
    fxDate: valuation?.fx.date ?? null,
    total: totalValue(held),
    change24hPct: portfolioChange(held),
    partial: held.some((token) => token.value === null),
    pricesUnavailable: valuation === null,
    tokens,
    allowance,
  };
}

function rawAmounts(balances: WalletBalances): Map<TokenSymbol, bigint> {
  const totals = new Map<TokenSymbol, bigint>(TOKEN_SYMBOLS.map((symbol) => [symbol, 0n]));
  totals.set('SOL', balances.lamports);
  for (const account of balances.tokenAccounts) {
    const symbol = SYMBOL_BY_MINT.get(account.mint);
    if (symbol !== undefined) totals.set(symbol, (totals.get(symbol) ?? 0n) + account.amount);
  }
  return totals;
}

function holding(symbol: TokenSymbol, raw: bigint, valuation: Valuation | null): TokenHolding {
  const { mint, decimals } = TOKENS[symbol];
  const amount = toDecimalString(raw, decimals);
  const quote = valuation?.prices.get(mint);
  if (valuation === null || quote === undefined) {
    return { symbol, amount, price: null, value: null, change24hPct: null };
  }
  const price = quote.usdPrice * valuation.fx.rate;
  return {
    symbol,
    amount,
    price,
    value: Number(amount) * price,
    change24hPct: usableChange(quote.change24hPct),
  };
}

/** Base units as an exact decimal string: 1500000000n with 9 decimals is "1.5". */
export function toDecimalString(raw: bigint, decimals: number): DecimalString {
  if (raw < 0n) throw new RangeError('A balance cannot be negative.');
  const digits = raw.toString().padStart(decimals + 1, '0');
  const whole = digits.slice(0, digits.length - decimals);
  const fraction = digits.slice(whole.length).replace(/0+$/, '');
  // Digits, then optionally a point and more digits: a decimal number by construction.
  return (fraction === '' ? whole : `${whole}.${fraction}`) as DecimalString;
}

function totalValue(held: readonly TokenHolding[]): number | null {
  if (held.length === 0) return 0;
  const values = held.flatMap((token) => (token.value === null ? [] : [token.value]));
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0);
}

/**
 * How much what the user holds now changed in value over 24 hours. Each
 * held, priced token's value a day ago is value / (1 + change / 100).
 * Prices are in USD, so currency moves don't count. Tokens without a price
 * are left out, as they are from the total. Null when nothing held has a
 * price, as when nothing is held, and when any held, priced token has no
 * change: an unknown part makes the whole unknown, never flat.
 */
function portfolioChange(held: readonly TokenHolding[]): number | null {
  let now = 0;
  let before = 0;
  for (const token of held) {
    if (token.value === null) continue;
    if (token.change24hPct === null) return null;
    now += token.value;
    before += token.value / (1 + token.change24hPct / 100);
  }
  return before > 0 ? ((now - before) / before) * 100 : null;
}

/** A fall of 100% or more can't end at a price above zero, so such a change is ignored. */
function usableChange(change: number | null): number | null {
  return change !== null && Number.isFinite(change) && change > -100 ? change : null;
}
