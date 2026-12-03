/**
 * Exact conversions between decimal strings and integer base units (lamports
 * for SOL, the smallest unit of an SPL token). No floating point anywhere.
 * This module has no dependencies, so `@voxsol/intents/base-units` can be
 * used without zod.
 */

/** The most SOL or any SPL token can hold or move, in base units: 2^64 - 1. */
export const U64_MAX = 18446744073709551615n;

/** A mint's decimals are a u8 on chain. */
export const MAX_TOKEN_DECIMALS = 255;

/**
 * Plain digits with at most one decimal point and digits after it: no sign,
 * exponent, spaces, grouping or extra leading zeros. "0.5" and "200" match;
 * "00.5", ".5", "5.", "1e9", "-1" and "1,000" do not.
 */
export const DECIMAL_PATTERN = /^(0|[1-9][0-9]*)(?:\.([0-9]+))?$/;

/** Why a decimal string has no exact amount in base units. */
export const BASE_UNITS_FAILURES = ['malformed', 'zero', 'too_precise', 'above_u64_max'] as const;

export type BaseUnitsFailure = (typeof BASE_UNITS_FAILURES)[number];

export type BaseUnitsResult =
  | { readonly ok: true; readonly baseUnits: bigint }
  | { readonly ok: false; readonly reason: BaseUnitsFailure };

interface DecimalParts {
  /** The digits before the point, "0" for amounts under one. */
  readonly whole: string;
  /** The digits after the point, as written, or "" when there is no point. */
  readonly fraction: string;
}

/** True if `value` is a whole number of decimals a mint can have, 0 to 255. */
export function isTokenDecimals(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= MAX_TOKEN_DECIMALS
  );
}

function assertTokenDecimals(decimals: number): void {
  if (!isTokenDecimals(decimals)) {
    throw new RangeError(
      `decimals must be a whole number from 0 to ${String(MAX_TOKEN_DECIMALS)}, got ${String(decimals)}.`,
    );
  }
}

/** Drops zeros from the end of a run of digits, without a regex that could backtrack. */
function trimTrailingZeros(digits: string): string {
  let end = digits.length;
  while (end > 0 && digits[end - 1] === '0') end -= 1;
  return digits.slice(0, end);
}

/** Splits a decimal string that matches DECIMAL_PATTERN, or returns null for anything else. */
function splitDecimal(value: string): DecimalParts | null {
  const match = DECIMAL_PATTERN.exec(value);
  if (match === null) return null;
  return { whole: match[1] ?? '', fraction: match[2] ?? '' };
}

function failure(reason: BaseUnitsFailure): BaseUnitsResult {
  return { ok: false, reason };
}

/**
 * Turns a decimal string into integer base units for a mint with `decimals`,
 * exactly, or says why it can't: `malformed` (not a plain decimal), `zero`,
 * `too_precise` (finer than one base unit, such as 0.0000000001 SOL) or
 * `above_u64_max`. Trailing zeros after the point are not extra precision.
 * Throws a RangeError only when `decimals` is not a whole number from 0 to
 * 255, which is a bug in the caller rather than a problem with the amount.
 */
export function resolveBaseUnits(value: string, decimals: number): BaseUnitsResult {
  assertTokenDecimals(decimals);
  const parts = splitDecimal(value);
  if (parts === null) return failure('malformed');
  const fraction = trimTrailingZeros(parts.fraction);
  if (parts.whole === '0' && fraction === '') return failure('zero');
  if (fraction.length > decimals) return failure('too_precise');
  // A whole part of 21 or more digits is at least 10^20, already above U64_MAX.
  if (parts.whole.length > 20) return failure('above_u64_max');
  const baseUnits = BigInt(parts.whole + fraction.padEnd(decimals, '0'));
  return baseUnits > U64_MAX ? failure('above_u64_max') : { ok: true, baseUnits };
}

/**
 * The exact decimal string for `baseUnits` of a mint with `decimals`, with
 * trailing zeros trimmed: 1000010000000n with 9 decimals gives "1000.01".
 * Throws a RangeError on negative base units or invalid decimals.
 */
export function baseUnitsToDecimal(baseUnits: bigint, decimals: number): string {
  assertTokenDecimals(decimals);
  if (baseUnits < 0n) throw new RangeError('baseUnits must be zero or more.');
  const digits = baseUnits.toString().padStart(decimals + 1, '0');
  const split = digits.length - decimals;
  const fraction = trimTrailingZeros(digits.slice(split));
  const whole = digits.slice(0, split);
  return fraction === '' ? whole : `${whole}.${fraction}`;
}
