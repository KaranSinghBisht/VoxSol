import { DbError } from '../errors.ts';
import type { JsonValue } from '../json.ts';

/**
 * The canonical JSON text of a value: RFC 8785 (the JSON Canonicalization
 * Scheme) for the values this package stores, which have no fractions.
 * No whitespace; object keys sorted by their UTF-16 code units (what
 * Array.prototype.sort does with no comparator); strings escaped as
 * JSON.stringify escapes them, which is what RFC 8785 specifies; integers
 * in plain decimal. The same value always gives the same text, in any
 * language that implements the RFC, so anyone holding a copy of the audit
 * log can check it without this code.
 */
export function canonicalJson(value: JsonValue): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new DbError('invalid_input');
    return String(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item: JsonValue) => canonicalJson(item)).join(',')}]`;
  }
  const record = value as Readonly<Record<string, JsonValue>>;
  const members = Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key] ?? null)}`);
  return `{${members.join(',')}}`;
}
