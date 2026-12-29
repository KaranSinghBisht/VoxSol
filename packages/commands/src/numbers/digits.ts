import { parsePlainDecimal, type Dec } from './decimal';

export type DigitsReading =
  | { readonly ok: true; readonly value: Dec }
  | { readonly ok: false; readonly reason: 'ambiguous' | 'not_a_number' };

/**
 * Indian grouping: "1,25,000", "12,34,56,789". The first group has one or two
 * digits and never starts with zero, here or below: nobody groups thousands
 * as "0,050", so that comma is most likely a decimal one, a thousand times less.
 */
const INDIAN = /^[1-9]\d?(?:,\d{2})*,\d{3}(?:\.\d+)?$/;
/** A whole number nobody writes: "0050" is most likely "0.050" with its point lost. */
const POINT_LOST = /^0+[1-9]\d*$/;
/** Western grouping: "125,000", "1,234,567". */
const WESTERN = /^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/;

/**
 * Reads a run of digits as typed. A point is always a decimal point. A comma
 * is only ever a grouping separator, in Indian or Western places; the two
 * agree on the value, so either is read. Any other comma ("1,5", "1,0000",
 * "0,050") or a second point ("1.000.000") has two readings (decimal comma, or
 * thousands) and is refused as ambiguous, and so is a whole number that
 * starts with a zero ("0050"): read as 50 it could be a thousand times too much.
 */
export function readDigits(text: string): DigitsReading {
  if (text.includes(',')) {
    if (!INDIAN.test(text) && !WESTERN.test(text)) return { ok: false, reason: 'ambiguous' };
    return readPlain(text.replaceAll(',', ''));
  }
  if (text.indexOf('.') !== text.lastIndexOf('.')) return { ok: false, reason: 'ambiguous' };
  if (POINT_LOST.test(text)) return { ok: false, reason: 'ambiguous' };
  return readPlain(text);
}

function readPlain(text: string): DigitsReading {
  const value = parsePlainDecimal(text);
  return value === null ? { ok: false, reason: 'not_a_number' } : { ok: true, value };
}
