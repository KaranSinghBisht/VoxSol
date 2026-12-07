import { baseUnitsToDecimal } from '@voxsol/intents/base-units';

/**
 * An exact non-negative decimal: `units / 10^scale`. Every number word maps
 * to one of these (डेढ़ is 15 / 10, सवा adds 25 / 100), so no amount ever
 * passes through a JavaScript float.
 */
export interface Dec {
  readonly units: bigint;
  readonly scale: number;
}

export const dec = (units: bigint | number, scale = 0): Dec => ({ units: BigInt(units), scale });

export const ZERO = dec(0);
export const ONE = dec(1);

/** 10^exponent, built from digits so no float is involved. */
const pow10 = (exponent: number): bigint => BigInt(`1${'0'.repeat(exponent)}`);

function align(a: Dec, b: Dec): readonly [bigint, bigint, number] {
  const scale = Math.max(a.scale, b.scale);
  return [a.units * pow10(scale - a.scale), b.units * pow10(scale - b.scale), scale];
}

export function addDec(a: Dec, b: Dec): Dec {
  const [x, y, scale] = align(a, b);
  return dec(x + y, scale);
}

/** `a - b`, for पौने ("a quarter less"). Callers only subtract less than they have. */
export function subDec(a: Dec, b: Dec): Dec {
  const [x, y, scale] = align(a, b);
  return dec(x - y, scale);
}

export function mulDec(a: Dec, b: Dec): Dec {
  return dec(a.units * b.units, a.scale + b.scale);
}

export function cmpDec(a: Dec, b: Dec): -1 | 0 | 1 {
  const [x, y] = align(a, b);
  if (x === y) return 0;
  return x < y ? -1 : 1;
}

export function isWhole(a: Dec): boolean {
  return a.units % pow10(a.scale) === 0n;
}

/** The exact decimal string with trailing zeros trimmed: dec(150, 1) gives "15". */
export function decToString(a: Dec): string {
  return baseUnitsToDecimal(a.units, a.scale);
}

/** Plain digits with at most one point: "500", "0.5", ".5", "007". Null for anything else. */
export function parsePlainDecimal(text: string): Dec | null {
  const match = /^(\d*)(?:\.(\d+))?$/.exec(text);
  if (match === null || text === '' || text === '.') return null;
  const whole = match[1] ?? '';
  const fraction = match[2] ?? '';
  if (whole === '' && fraction === '') return null;
  return dec(BigInt(`${whole}${fraction}` || '0'), fraction.length);
}
