// scripts/rpc-shape.ts imports this file under plain Node: keep it free of imports.

/**
 * JSON with every integer read as a bigint. Solana RPC answers carry u64
 * values (lamports, slots, a rent epoch of 2^64 - 1) that a JavaScript
 * number would round silently, and the transaction check compares balances
 * exactly. This is what Kit's own HTTP transport does, which the browser's
 * connection replaces (see json-rpc.ts). Numbers with a fraction or an
 * exponent stay numbers.
 */

/** A JSON number at a given position (the sticky flag anchors it there). */
const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
/** The key an integer is wrapped under while JSON.parse reads the text. */
const WRAPPED = '\u0000bigint';

function isDigitStart(char: string): boolean {
  return char === '-' || (char >= '0' && char <= '9');
}

/** The position just past the string that opens at `start`, escapes included. */
function endOfString(json: string, start: number): number {
  let index = start + 1;
  while (index < json.length) {
    const char = json[index];
    if (char === '\\') index += 2;
    else if (char === '"') return index + 1;
    else index += 1;
  }
  return index;
}

/** `json` with each integer outside a string written as {"\u0000bigint":"<digits>"}. */
function wrapIntegers(json: string): string {
  const parts: string[] = [];
  let index = 0;
  while (index < json.length) {
    const char = json.charAt(index);
    if (char === '"') {
      const end = endOfString(json, index);
      parts.push(json.slice(index, end));
      index = end;
      continue;
    }
    NUMBER.lastIndex = index;
    const number = isDigitStart(char) ? NUMBER.exec(json)?.[0] : undefined;
    if (number === undefined) {
      parts.push(char);
      index += 1;
      continue;
    }
    parts.push(/[.eE]/.test(number) ? number : `{"\\u0000bigint":"${number}"}`);
    index += number.length;
  }
  return parts.join('');
}

function unwrap(_key: string, value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
  const keys = Object.keys(value);
  if (keys.length !== 1 || keys[0] !== WRAPPED) return value;
  const digits: unknown = (value as Record<string, unknown>)[WRAPPED];
  return typeof digits === 'string' ? BigInt(digits) : value;
}

/** Parses `json` like JSON.parse, with integers as bigints. Throws a SyntaxError like it. */
export function parseJsonWithBigInts(json: string): unknown {
  return JSON.parse(wrapIntegers(json), unwrap);
}

/** JSON for a request: bigints as plain numbers, which they must fit exactly. */
export function stringifyJsonWithBigInts(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (typeof item !== 'bigint') return item;
    if (item > BigInt(Number.MAX_SAFE_INTEGER) || item < BigInt(Number.MIN_SAFE_INTEGER)) {
      throw new RangeError('A bigint in an RPC request is too large for a JSON number.');
    }
    return Number(item);
  });
}
