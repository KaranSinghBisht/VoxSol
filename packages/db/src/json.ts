import * as z from 'zod';
import { isStorableText } from './schemas.ts';

/**
 * The JSON this package stores in jsonb columns (audit data, rebuild data,
 * log fields): strings, safe integers, booleans, null, arrays and plain
 * objects. No fractions in what is hashed or rebuilt: the audit chain's
 * canonical JSON writes integers only, and amounts are decimal strings, as
 * everywhere else. A route's stored answer to a retry is the one exception
 * (isAnswerJsonObject): it is replayed, never hashed, and holds prices.
 */
export type JsonValue = string | number | boolean | null | readonly JsonValue[] | JsonObject;

export interface JsonObject {
  readonly [key: string]: JsonValue;
}

const MAX_DEPTH = 8;
const MAX_ENTRIES = 64;
const MAX_KEY_LENGTH = 64;
const MAX_TEXT_LENGTH = 4096;

function isPlainObject(value: object): boolean {
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function isJsonText(text: string, maxLength: number): boolean {
  return text.length <= maxLength && isStorableText(text);
}

function isJsonArray(value: readonly unknown[], depth: number, numbers: NumberRule): boolean {
  return (
    value.length <= MAX_ENTRIES && value.every((item) => isJsonUnder(item, depth + 1, numbers))
  );
}

function isJsonRecord(value: object, depth: number, numbers: NumberRule): boolean {
  if (!isPlainObject(value)) return false;
  const entries = Object.entries(value);
  return (
    entries.length <= MAX_ENTRIES &&
    entries.every(
      ([key, item]) => isJsonText(key, MAX_KEY_LENGTH) && isJsonUnder(item, depth + 1, numbers),
    )
  );
}

/** Which numbers a value may hold: safe integers only, or any finite number. */
type NumberRule = (value: number) => boolean;

const INTEGERS: NumberRule = Number.isSafeInteger;
const FINITE: NumberRule = Number.isFinite;

function isJsonUnder(value: unknown, depth: number, numbers: NumberRule): boolean {
  if (depth > MAX_DEPTH) return false;
  if (value === null || typeof value === 'boolean') return true;
  if (typeof value === 'string') return isJsonText(value, MAX_TEXT_LENGTH);
  if (typeof value === 'number') return numbers(value);
  if (Array.isArray(value)) return isJsonArray(value, depth, numbers);
  if (typeof value === 'object') return isJsonRecord(value, depth, numbers);
  return false;
}

/** Whether `value` is JSON this package will store, within its size limits. */
export function isJsonValue(value: unknown, depth = 0): value is JsonValue {
  return isJsonUnder(value, depth, INTEGERS);
}

export function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && isJsonValue(value);
}

export const JsonObjectSchema = z.custom<JsonObject>(isJsonObject);

/**
 * A route's answer, kept for a retry with the same Idempotency-Key: the same
 * limits, and any finite number, because plan answers carry prices with
 * fractions (132.27 dollars a SOL, 90.15 rupees a dollar). jsonb keeps a
 * number's decimal digits, and JSON.parse reads them back as the same double.
 */
export function isAnswerJsonObject(value: unknown): value is JsonObject {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    isJsonUnder(value, 0, FINITE)
  );
}

export const AnswerJsonObjectSchema = z.custom<JsonObject>(isAnswerJsonObject);
