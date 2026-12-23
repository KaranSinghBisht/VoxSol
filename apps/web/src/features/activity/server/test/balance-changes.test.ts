import { describe, expect, it } from 'vitest';
import { largestOf } from '../balance-changes';

/** Who is named as the other side of a transaction: whoever's balance changed most. */
describe('largestOf', () => {
  const named = (...changes: [string, bigint][]) => largestOf(new Map(changes));

  it('is whoever’s change was largest, wherever they come in the transaction', () => {
    expect(named(['a', 1n], ['b', 3n], ['c', 2n])).toBe('b');
    expect(named(['b', 3n], ['a', 1n])).toBe('b');
    expect(named(['a', 1n], ['b', 3n])).toBe('b');
  });

  it('is the address that sorts first when two changed as much, in either order', () => {
    expect(named(['a', 3n], ['b', 3n])).toBe('a');
    expect(named(['b', 3n], ['a', 3n])).toBe('a');
  });

  it('is nobody when nobody’s changed', () => {
    expect(named()).toBeNull();
  });
});
