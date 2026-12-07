import { z } from 'zod';
import { isStorableText } from './schemas.ts';

/**
 * The JSON this package stores in jsonb columns (audit data, rebuild data,
 * log fields): strings, safe integers, booleans, null, arrays and plain
 * objects. No fractions, so every value survives a round trip through
 * jsonb and JSON.parse unchanged, which the audit chain's hashes rely on.
 * Amounts are decimal strings, as everywhere else.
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

function isJsonArray(value: readonly unknown[], depth: number): boolean {
  return value.length <= MAX_ENTRIES && value.every((item) => isJsonValue(item, depth + 1));
}

function isJsonRecord(value: object, depth: number): boolean {
  if (!isPlainObject(value)) return false;
  const entries = Object.entries(value);
  return (
    entries.length <= MAX_ENTRIES &&
    entries.every(([key, item]) => isJsonText(key, MAX_KEY_LENGTH) && isJsonValue(item, depth + 1))
  );
}

/** Whether `value` is JSON this package will store, within its size limits. */
export function isJsonValue(value: unknown, depth = 0): value is JsonValue {
  if (depth > MAX_DEPTH) return false;
  if (value === null || typeof value === 'boolean') return true;
  if (typeof value === 'string') return isJsonText(value, MAX_TEXT_LENGTH);
  if (typeof value === 'number') return Number.isSafeInteger(value);
  if (Array.isArray(value)) return isJsonArray(value, depth);
  if (typeof value === 'object') return isJsonRecord(value, depth);
  return false;
}

export function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && isJsonValue(value);
}

export const JsonObjectSchema = z.custom<JsonObject>(isJsonObject);
