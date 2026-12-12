import { describe, expect, it } from 'vitest';
import {
  MAX_REFRESH_MARKS,
  markBalanceRefresh,
  takeBalanceRefresh,
} from '../server/balance-refresh';

describe('balance refresh marks', () => {
  it('skips the cache once per mark', () => {
    markBalanceRefresh('wallet-once');
    expect(takeBalanceRefresh('wallet-once')).toBe(true);
    expect(takeBalanceRefresh('wallet-once')).toBe(false);
  });

  it('drops old marks once there are too many, instead of growing without end', () => {
    for (let i = 0; i < MAX_REFRESH_MARKS; i += 1) markBalanceRefresh(`wallet-${String(i)}`);
    markBalanceRefresh('wallet-latest');
    // The set was cleared before the latest mark: an older one is gone, the latest stays.
    expect(takeBalanceRefresh('wallet-0')).toBe(false);
    expect(takeBalanceRefresh('wallet-latest')).toBe(true);
  });
});
