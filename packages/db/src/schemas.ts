import { decodeBase58, isSolanaAddress, U64_MAX } from '@voxsol/intents';
import * as z from 'zod';
import { DbError } from './errors.ts';

/** Our own user ID: a UUID as Postgres prints it, lower case. */
export const UserId = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

/** Any of our own row IDs. Same shape as a user ID. */
export const RowId = UserId;

/** The `sub` of a verified Privy access token. */
export const PrivyUserId = z.string().regex(/^did:privy:[A-Za-z0-9]{1,128}$/);

/** A Solana address: base58 that decodes to exactly 32 bytes. */
export const SolanaAddress = z.string().refine(isSolanaAddress);

/** An Ed25519 signature in base58: a transaction signature or a message signature. */
export const Base58Signature = z
  .string()
  .regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/, { abort: true })
  .refine((text) => decodeBase58(text)?.length === 64);

/**
 * A whole number of base units as a decimal string, 0 to U64_MAX. Never a
 * JavaScript number. The shape check aborts first, so BigInt only ever
 * sees digits.
 */
export const BaseUnits = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,19})$/, { abort: true })
  .refine((text) => BigInt(text) <= U64_MAX);

/** Base units, more than zero. */
export const PositiveBaseUnits = BaseUnits.refine((text) => text !== '0');

/** A non-negative decimal as a string, for prices, rates and values. */
export const DecimalString = z.string().regex(/^(0|[1-9][0-9]{0,24})(\.[0-9]{1,18})?$/);

/** An ISO 4217 code such as INR or USD. */
export const CurrencyCode = z.string().regex(/^[A-Z]{3}$/);

export const LANGUAGES = ['en', 'hi'] as const;
export const Language = z.enum(LANGUAGES);
export type Language = z.infer<typeof Language>;

/** A short fixed code, such as a failure reason: never free text. */
export const FixedCode = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/);

/** A real moment. Every function takes `now` from its caller, so tests inject the clock. */
export const Moment = z.date().refine((date) => !Number.isNaN(date.getTime()));

/** A lone surrogate (with the u flag, a valid pair is one code point and doesn't match). */
const LONE_SURROGATE = /\p{Cs}/u;

/** Text Postgres stores as it is: well-formed UTF-16 and no NUL character. */
export function isStorableText(text: string): boolean {
  return !LONE_SURROGATE.test(text) && !text.includes('\u0000');
}

export const StorableText = z.string().refine(isStorableText);

/**
 * Parses a caller's input, failing with a fixed code and no detail. A check
 * that throws (it shouldn't) counts as a refusal too, so nothing but a
 * DbError leaves this package.
 */
export function parseInput<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  let result: z.ZodSafeParseResult<z.output<T>>;
  try {
    result = schema.safeParse(value);
  } catch {
    throw new DbError('invalid_input');
  }
  if (!result.success) throw new DbError('invalid_input');
  return result.data;
}

/** Parses a row the database returned. A mismatch is our bug, not the caller's. */
export function parseRow<T extends z.ZodType>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (!result.success) throw new DbError('database_error');
  return result.data;
}
