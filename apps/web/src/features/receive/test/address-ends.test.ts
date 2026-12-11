import { describe, expect, it } from 'vitest';
import { addressEnds } from '../address-ends';

describe('addressEnds', () => {
  it('returns the first and last four characters', () => {
    expect(addressEnds('So11111111111111111111111111111111111111112')).toEqual({
      first: 'So11',
      last: '1112',
    });
  });

  it('returns null when there are not eight characters to split', () => {
    expect(addressEnds('1234567')).toBeNull();
    expect(addressEnds('')).toBeNull();
  });
});
