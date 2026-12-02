import { containsAddressLike as intentsContainsAddressLike, TOKEN_SYMBOLS } from '@voxsol/intents';
import { describe, expect, it } from 'vitest';
import { containsAddressLike, TICKERS } from '../src/index';

describe('shared with @voxsol/intents', () => {
  it('speaks exactly the tokens intents allows', () => {
    expect(Object.keys(TICKERS).sort()).toEqual([...TOKEN_SYMBOLS].sort());
  });

  it('guards with the same address pattern', () => {
    expect(containsAddressLike).toBe(intentsContainsAddressLike);
  });
});
