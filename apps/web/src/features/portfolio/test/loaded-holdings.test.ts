import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Holdings, TokenHolding } from '../holdings';
import {
  portfolioServerSnapshot,
  portfolioSnapshot,
  publishPortfolio,
  snapshotOf,
  subscribePortfolio,
  type PortfolioSnapshot,
} from '../loaded-holdings';

const SOL: TokenHolding = { symbol: 'SOL', amount: '2', price: 90, value: 180, change24hPct: 1 };
const USDC: TokenHolding = { symbol: 'USDC', amount: '5', price: 1, value: 5, change24hPct: 0 };
const HOLDINGS: Holdings = {
  currency: 'USD',
  fxDate: null,
  total: 185,
  change24hPct: 1,
  partial: false,
  pricesUnavailable: false,
  tokens: [SOL],
  allowance: { state: 'held', value: 5, tokens: [USDC] },
};
const PENDING: PortfolioSnapshot = { status: 'pending' };

afterEach(() => {
  publishPortfolio(PENDING);
});

describe('the balances the card has loaded, for the rest of the page', () => {
  it('gives the latest ones, and tells everyone listening until they stop', () => {
    const [stays, leaves] = [vi.fn(), vi.fn()];
    const stop = subscribePortfolio(stays);
    subscribePortfolio(leaves)();
    const ready = snapshotOf({ state: 'ready', holdings: HOLDINGS, updatedAt: 1, problem: null });
    publishPortfolio(ready);
    expect(portfolioSnapshot()).toBe(ready);
    expect(stays).toHaveBeenCalledTimes(1);
    expect(leaves).not.toHaveBeenCalled();
    stop();
    publishPortfolio(PENDING);
    expect(portfolioSnapshot()).toBe(PENDING);
    expect(stays).toHaveBeenCalledTimes(1);
  });

  it('holds the wallet’s tokens and the allowance’s apart', () => {
    expect(snapshotOf({ state: 'ready', holdings: HOLDINGS, updatedAt: 1, problem: null })).toEqual(
      {
        status: 'ready',
        currency: 'USD',
        pricesUnavailable: false,
        tokens: [{ symbol: 'SOL', amount: '2', price: 90 }],
        allowance: [{ symbol: 'USDC', amount: '5', price: 1 }],
      },
    );
  });

  it('knows nothing of the allowance when there is none or it could not be read', () => {
    for (const state of ['none', 'unavailable'] as const) {
      const holdings = { ...HOLDINGS, allowance: { state } };
      expect(snapshotOf({ state: 'ready', holdings, updatedAt: 1, problem: null })).toMatchObject({
        status: 'ready',
        allowance: [],
      });
    }
  });

  it('is pending until there are balances to show, as on the server', () => {
    expect(snapshotOf({ state: 'loading' })).toEqual(PENDING);
    expect(portfolioServerSnapshot()).toEqual(PENDING);
  });
});
