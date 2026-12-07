import { describe, expect, it } from 'vitest';
import { parseJsonWithBigInts, stringifyJsonWithBigInts } from '../json';

describe('parseJsonWithBigInts', () => {
  it('reads every integer as a bigint, u64 values exactly', () => {
    const parsed = parseJsonWithBigInts(
      '{"rentEpoch":18446744073709551615,"lamports":9007199254740993,"slot":0,"neg":-5}',
    );
    expect(parsed).toEqual({
      rentEpoch: 18446744073709551615n,
      lamports: 9007199254740993n,
      slot: 0n,
      neg: -5n,
    });
  });

  it('keeps fractions and exponents as numbers', () => {
    expect(parseJsonWithBigInts('[1.5, 2e3, -0.25, 1E-2]')).toEqual([1.5, 2000, -0.25, 0.01]);
  });

  it('leaves digits inside strings alone, escaped quotes included', () => {
    expect(parseJsonWithBigInts('{"a":"12\\"34","b":"\\\\","c":7}')).toEqual({
      a: '12"34',
      b: '\\',
      c: 7n,
    });
  });

  it('reads integers inside arrays and nested objects', () => {
    expect(parseJsonWithBigInts('{"x":[1,{"y":[2,3]}],"z":true,"n":null}')).toEqual({
      x: [1n, { y: [2n, 3n] }],
      z: true,
      n: null,
    });
  });

  it('throws on what JSON.parse refuses', () => {
    expect(() => parseJsonWithBigInts('{"a":01}')).toThrow();
    expect(() => parseJsonWithBigInts('{"a":-}')).toThrow();
    expect(() => parseJsonWithBigInts('<html>')).toThrow();
  });

  it('turns a forged wrapper with no digits into a parse error, not a value', () => {
    expect(() => parseJsonWithBigInts('{"a":{"\\u0000bigint":"12x"}}')).toThrow();
  });
});

describe('stringifyJsonWithBigInts', () => {
  it('writes bigints as JSON numbers', () => {
    expect(stringifyJsonWithBigInts({ minContextSlot: 123n, list: [1n] })).toBe(
      '{"minContextSlot":123,"list":[1]}',
    );
  });

  it('refuses a bigint a JSON number would round', () => {
    expect(() => stringifyJsonWithBigInts({ slot: 2n ** 60n })).toThrow(RangeError);
  });
});
