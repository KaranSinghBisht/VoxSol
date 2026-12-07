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

/** Basis points, 0 to 10,000. */
export const Bps = z.number().int().min(0).max(10_000);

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
