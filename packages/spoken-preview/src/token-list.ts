import { isSolanaAddress } from '@voxsol/intents/address';
import { containsHiddenCharacter } from '@voxsol/intents/contact-name';
import { TOKEN_SYMBOLS, TOKENS } from '@voxsol/intents/tokens';
import { holdsAddressLike } from './guard';
import type { RegisteredToken, TokenRegistry } from './registry';
import { TICKERS } from './tickers';

/** Wrapped SOL. A non-zero network fee is lamports of this mint, at 9 decimals. */
export const WRAPPED_SOL_MINT = TOKENS.SOL.mint;

const MAX_LIST_DECIMALS = 18;
const MAX_SPOKEN_LENGTH = 40;

/** 1 to 10 characters: a letter, then letters or digits, such as "BONK" or "cbBTC". */
const TICKER = /^[A-Za-z][A-Za-z0-9]{0,9}$/;

/** Letters and combining marks, words split by one space. Digits never match. */
const SPOKEN = /^[\p{L}\p{M}]+(?: [\p{L}\p{M}]+)*$/u;

/** One token a developer binds a describer to, checked when the describer is made. */
export interface TokenListEntry {
  readonly mint: string;
  readonly symbol: string;
  readonly decimals: number;
  readonly spoken: { readonly en: string; readonly hi: string };
}

type Fields = Readonly<Record<string, unknown>>;

function isArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

function asFields(value: unknown, message: string): Fields {
  if (typeof value !== 'object' || value === null || isArray(value)) throw new TypeError(message);
  return value as Fields;
}

function assertMint(value: unknown): string {
  if (typeof value !== 'string') throw new TypeError('A mint must be a string.');
  if (!isSolanaAddress(value)) throw new RangeError('A mint must be a Solana address.');
  return value;
}

function assertTicker(value: unknown): string {
  if (typeof value !== 'string') throw new TypeError('A ticker must be a string.');
  if (!TICKER.test(value)) {
    throw new RangeError('A ticker must be 1 to 10 characters: a letter, then letters or digits.');
  }
  return value;
}

function assertDecimals(value: unknown): number {
  if (typeof value !== 'number') throw new TypeError('Decimals must be a number.');
  if (!Number.isInteger(value) || value < 0 || value > MAX_LIST_DECIMALS) {
    throw new RangeError(`Decimals must be a whole number from 0 to ${String(MAX_LIST_DECIMALS)}.`);
  }
  return value;
}

/**
 * Wrapped SOL is the network fee's mint, so its decimals are the chain's, not
 * a choice. Any other mint may use the ticker the developer supplies.
 */
function assertSol(mint: string, symbol: string, decimals: number): void {
  if (symbol.toUpperCase() === 'SOL' && mint !== WRAPPED_SOL_MINT) {
    throw new RangeError('The ticker SOL is only for the wrapped SOL mint.');
  }
  if (mint === WRAPPED_SOL_MINT && (symbol !== 'SOL' || decimals !== 9)) {
    throw new RangeError('Wrapped SOL must use the ticker SOL and 9 decimals.');
  }
}

function assertSpokenName(value: unknown): string {
  if (typeof value !== 'string') throw new TypeError('A spoken name must be a string.');
  if (value.length > MAX_SPOKEN_LENGTH || !SPOKEN.test(value)) {
    throw new RangeError('A spoken name must be letters and single spaces, with no digits.');
  }
  const disguised =
    value.normalize('NFKC') !== value || containsHiddenCharacter(value) || holdsAddressLike(value);
  if (disguised) {
    throw new RangeError(
      'A spoken name must be plain letters, with no hidden characters or an address.',
    );
  }
  return value;
}

function readSpoken(value: unknown): TokenListEntry['spoken'] {
  const fields = asFields(value, 'Each token needs spoken names for en and hi.');
  return { en: assertSpokenName(fields.en), hi: assertSpokenName(fields.hi) };
}

/** Copies one entry, reading each field once so a later change cannot reach the describer. */
function readEntry(value: unknown): TokenListEntry {
  const fields = asFields(value, 'A token list entry must be an object.');
  const mint = assertMint(fields.mint);
  const symbol = assertTicker(fields.symbol);
  const decimals = assertDecimals(fields.decimals);
  const spoken = readSpoken(fields.spoken);
  assertSol(mint, symbol, decimals);
  return Object.freeze({ mint, symbol, decimals, spoken: Object.freeze(spoken) });
}

/** Tickers that differ only in case would read as one token, so they count as the same. */
function assertUnique(entries: readonly TokenListEntry[]): void {
  const mints = new Set<string>();
  const symbols = new Set<string>();
  for (const entry of entries) {
    if (mints.has(entry.mint)) throw new RangeError('The token list has two entries for one mint.');
    const symbol = entry.symbol.toUpperCase();
    if (symbols.has(symbol)) {
      throw new RangeError('The token list has two entries for one ticker.');
    }
    mints.add(entry.mint);
    symbols.add(symbol);
  }
}

/** The built-in SOL, USDC and USDT entries, copied so a caller can add tokens beside them. */
export function defaultTokenList(): readonly TokenListEntry[] {
  return TOKEN_SYMBOLS.map((symbol) =>
    Object.freeze({
      mint: TOKENS[symbol].mint,
      symbol,
      decimals: TOKENS[symbol].decimals,
      spoken: Object.freeze({ en: TICKERS[symbol].en, hi: TICKERS[symbol].hi }),
    }),
  );
}

/** Checks `list` and freezes a registry. An unknown mint then throws, and decimals stay put. */
export function registryFromList(list: unknown): TokenRegistry {
  if (!isArray(list)) throw new TypeError('A token list must be an array.');
  if (list.length === 0) throw new RangeError('A token list needs at least one token.');
  const entries = list.map(readEntry);
  assertUnique(entries);
  const byMint = new Map<string, RegisteredToken>();
  for (const entry of entries) {
    byMint.set(
      entry.mint,
      Object.freeze({ symbol: entry.symbol, decimals: entry.decimals, spoken: entry.spoken }),
    );
  }
  return Object.freeze({
    feeMint: WRAPPED_SOL_MINT,
    find(mint: string): RegisteredToken | null {
      return byMint.get(mint) ?? null;
    },
  });
}
