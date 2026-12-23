import { describe, expect, it } from 'vitest';
import type { LoadedToken, PortfolioSnapshot } from '@/features/portfolio/loaded-holdings';
import { heldTokens } from '../holdings-notice';

function sol(amounts: readonly string[]): readonly LoadedToken[] {
  return amounts.map((amount) => ({
    symbol: 'SOL',
    amount: amount as `${number}`,
    price: null,
  }));
}

function ready(amounts: readonly string[], inAllowance: readonly string[] = []): PortfolioSnapshot {
  return {
    status: 'ready',
    currency: 'USD',
    pricesUnavailable: false,
    tokens: sol(amounts),
    allowance: sol(inAllowance),
  };
}

describe('what the sheet says is still held', () => {
  it('says nothing until the portfolio has loaded', () => {
    expect(heldTokens({ status: 'pending' }, 'en')).toBeNull();
  });

  it('says nothing when every amount is zero', () => {
    expect(heldTokens(ready(['0', '0.00']), 'en')).toBeNull();
  });

  it("names a token that is not zero, with the portfolio's own grouping", () => {
    expect(heldTokens(ready(['0', '1234.5']), 'en')).toEqual([
      { symbol: 'SOL', text: '1,234.5', inAllowance: false },
    ]);
  });

  it("names the AI allowance's money too, after the wallet's, and marks it", () => {
    expect(heldTokens(ready(['2'], ['0', '0.5']), 'en')).toEqual([
      { symbol: 'SOL', text: '2', inAllowance: false },
      { symbol: 'SOL', text: '0.5', inAllowance: true },
    ]);
  });

  it('names it when the wallet itself is empty', () => {
    expect(heldTokens(ready(['0'], ['0.5']), 'en')).toEqual([
      { symbol: 'SOL', text: '0.5', inAllowance: true },
    ]);
  });
});
