export const LANGUAGES = ['en', 'hi'] as const;

export type Language = (typeof LANGUAGES)[number];

/** `text` uses digits and ₹ for screens. `speech` spells everything out for text-to-speech. */
export type PreviewMode = 'text' | 'speech';

/** The language and mode one preview is written in. */
export interface Voice {
  readonly lang: Language;
  readonly mode: PreviewMode;
}

/**
 * Which way speech rounds a token amount to keep it short. Text never rounds:
 * it shows the exact amount. Money leaving rounds `up` and is said with
 * "at most"; money arriving rounds `down` and is said with "at least".
 */
export type TokenRounding = 'up' | 'down';

/** Currencies a valuation can be in: rupees today, the user's own currency next. */
export const CURRENCIES = ['INR'] as const;

export type Currency = (typeof CURRENCIES)[number];

/** What an amount is worth. An estimate, always read with "about". */
export interface Valuation {
  readonly amount: number;
  readonly currency: Currency;
}

/**
 * An exact token amount in integer base units: lamports for SOL, the smallest
 * unit of an SPL token. The token is named by its mint alone. The built-in
 * preview reads the symbol and decimals from the built-in token registry,
 * and a describer reads the list it was given. Either way no caller's
 * metadata can make a payment sound 1,000 times smaller.
 */
export interface TokenAmount {
  /** A mint from the token registry. SOL, native or wrapped, uses the wrapped SOL mint. */
  readonly mint: string;
  readonly baseUnits: bigint;
}

/** A token amount and what it is worth, or null when no price is available. */
export interface ValuedTokenAmount extends TokenAmount {
  readonly value: Valuation | null;
}

/** A saved contact, as verified against the user's signed address book. */
export interface ContactCounterparty {
  readonly kind: 'contact';
  readonly name: string;
  readonly address: string;
}

/** A swap, through a venue such as Jupiter. */
export interface SwapCounterparty {
  readonly kind: 'swap';
  readonly venue: string;
}

export type Counterparty = ContactCounterparty | SwapCounterparty;

/** Tokens leaving the wallet, and where they go. */
export interface OutgoingMovement extends ValuedTokenAmount {
  readonly direction: 'out';
  readonly counterparty: Counterparty;
}

/** Tokens arriving in the wallet: the minimum the transaction guarantees. */
export interface IncomingMovement extends ValuedTokenAmount {
  readonly direction: 'in';
}

export type TokenMovement = OutgoingMovement | IncomingMovement;

/** The Solana network fee: the exact lamports, and what they are worth when a price is known. */
export interface NetworkFee {
  readonly lamports: bigint;
  readonly value: Valuation | null;
}

/** Whose token account a deposit opens: the contact's (a send) or the user's own (a swap). */
export type DepositHolder = 'recipient' | 'you';

/**
 * SOL that opens a token account. Not a network fee: it stays in the new
 * account, which belongs to the contact in a send (they keep it) and to the
 * user in a swap (it stays in their own account).
 */
export interface AccountDeposit {
  readonly lamports: bigint;
  readonly value: Valuation | null;
  readonly holder: DepositHolder;
  /** The token the new account holds: a mint from the registry. */
  readonly mint: string;
}

/** The balance changes a transaction simulation reported for the user's wallet. */
export interface BalanceDiff {
  readonly movements: readonly TokenMovement[];
  readonly networkFee: NetworkFee;
  /** A routing fee charged in a token, such as Jupiter's on a swap. */
  readonly routingFee?: ValuedTokenAmount;
  /** The deposit that opens a token account, when the transaction opens one. */
  readonly accountDeposit?: AccountDeposit;
}

export function assertLanguage(lang: string): asserts lang is Language {
  if (!(LANGUAGES as readonly string[]).includes(lang)) {
    throw new RangeError(`Unsupported language "${lang}". Use one of: ${LANGUAGES.join(', ')}.`);
  }
}

export function assertMode(mode: string): asserts mode is PreviewMode {
  if (mode !== 'text' && mode !== 'speech') {
    throw new RangeError(`Unsupported mode "${mode}". Use "text" or "speech".`);
  }
}

export function assertRounding(rounding: string): asserts rounding is TokenRounding {
  if (rounding !== 'up' && rounding !== 'down') {
    throw new RangeError(`Unsupported rounding "${rounding}". Use "up" or "down".`);
  }
}

/** Returns `value` with -0 turned into 0, or throws if it is negative, NaN or infinite. */
export function nonNegative(value: number, label: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${label} must be a finite number of zero or more, got ${String(value)}.`);
  }
  return value === 0 ? 0 : value;
}
