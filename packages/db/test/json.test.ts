import { describe, expect, it } from 'vitest';
import { isAnswerJsonObject, isJsonObject } from '../src/json.ts';

describe('stored JSON', () => {
  it('keeps fractions out of what is hashed or rebuilt', () => {
    expect(isJsonObject({ price: 132 })).toBe(true);
    expect(isJsonObject({ price: 132.27 })).toBe(false);
    expect(isJsonObject({ nested: [{ rate: 0.5 }] })).toBe(false);
  });

  it('lets an answer kept for a retry hold any finite number, within the same limits', () => {
    expect(isAnswerJsonObject({ valuation: { inrPerUsd: 90.1534, prices: [132.27, 1e-7] } })).toBe(
      true,
    );
    expect(isAnswerJsonObject({ price: Number.NaN })).toBe(false);
    expect(isAnswerJsonObject({ price: Number.NEGATIVE_INFINITY })).toBe(false);
    expect(isAnswerJsonObject({ text: 'x'.repeat(4097) })).toBe(false);
    let deep: unknown = 1.5;
    for (let level = 0; level < 10; level += 1) deep = { deep };
    expect(isAnswerJsonObject(deep)).toBe(false);
    expect(isAnswerJsonObject([1.5])).toBe(false);
  });
});
