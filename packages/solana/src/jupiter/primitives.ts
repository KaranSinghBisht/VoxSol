import { decodeBase58, isSolanaAddress } from '@voxsol/intents/address';
import { U64_MAX } from '@voxsol/intents/base-units';
import { z } from 'zod';

/** Plain digits, no sign or leading zeros: how Jupiter writes token amounts. */
const U64_DIGITS = /^(0|[1-9][0-9]{0,19})$/;

/**
 * A token amount in base units, sent as a string and read as a bigint, so
 * nothing passes through a JavaScript number. At most 2^64 - 1.
 */
export const U64String = z
  .string()
  .regex(U64_DIGITS)
  .refine((value) => BigInt(value) <= U64_MAX)
  .transform((value) => BigInt(value));

/** A Solana address: base58 that decodes to exactly 32 bytes. */
export const Address = z.string().refine(isSolanaAddress);

/** Whole basis points, 0 to 10,000: for rates VoxSol sends. */
export const Bps = z.number().int().min(0).max(10_000);

/** A rate as its shortest decimal: up to 10,000 with at most six decimal places. */
const RATE_TEXT = /^(0|[1-9][0-9]{0,4})(?:\.([0-9]{1,6}))?$/;

/**
 * A basis-point rate Jupiter sends as a JSON "number", kept exactly as a
 * decimal string ("2", "12.5"), never used as a float. A fractional rate is
 * read, not refused; one beyond six decimal places or 10,000 bps is.
 */
export const Rate = z
  .number()
  .min(0)
  .max(10_000)
  .refine((value) => RATE_TEXT.test(String(value)))
  .transform((value) => String(value));

/** A rate from `Rate` in millionths of a basis point, for exact comparison. */
export function rateMicros(rate: string): bigint {
  const match = RATE_TEXT.exec(rate);
  if (match === null) throw new RangeError('not a rate');
  return BigInt(match[1] ?? '0') * 1_000_000n + BigInt((match[2] ?? '').padEnd(6, '0'));
}

/** Lamports, a whole number Jupiter sends as a JSON number, read as a bigint. */
export const Lamports = z
  .number()
  .int()
  .min(0)
  .max(Number.MAX_SAFE_INTEGER)
  .transform((value) => BigInt(value));

/**
 * Freezes plain objects and arrays all the way down. Byte arrays are left
 * as they are: a typed array with elements can't be frozen.
 */
export function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

/** Canonical base64: whole groups of four, padding only at the end. */
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/**
 * Base64 of at most `maxBytes` bytes. Swap transactions are small (1,232
 * bytes at most for v0), so the cap keeps an oversized body from reaching a
 * decoder.
 */
export function base64Up(maxBytes: number) {
  return z
    .string()
    .max(Math.ceil(maxBytes / 3) * 4)
    .regex(BASE64);
}

/** True for a base58 transaction signature: 64 bytes. */
export function isSignature(value: string): boolean {
  return value.length >= 64 && value.length <= 88 && decodeBase58(value)?.length === 64;
}

/** Jupiter's request IDs: an opaque token, printable and short. */
export const RequestId = z.string().regex(/^[\x21-\x7e]{1,256}$/);

/** A venue label shown to users, such as "Raydium CLMM": printable ASCII, short. */
const LABEL = /^[\x20-\x7e]{1,64}$/;

/**
 * The venues a route passed through, in order and without repeats. A label
 * that isn't short printable ASCII is left out rather than shown.
 */
export function venueLabels(labels: readonly string[]): readonly string[] {
  return Object.freeze([...new Set(labels.filter((label) => LABEL.test(label)))]);
}
