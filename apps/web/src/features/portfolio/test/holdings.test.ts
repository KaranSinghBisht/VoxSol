import { describe, expect, it } from 'vitest';
import {
  buildHoldings,
  buildUnpricedHoldings,
  toDecimalString,
  type FxQuote,
  type UsdPrice,
  type UsdPrices,
  type UserBalances,
  type WalletBalances,
} from '../holdings';
import { TOKENS } from '../tokens';

const SOL_MINT = TOKENS.SOL.mint;
const USDC_MINT = TOKENS.USDC.mint;
const USDT_MINT = TOKENS.USDT.mint;
const BONK_MINT = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';

const USD: FxQuote = { currency: 'USD', rate: 1, date: null };
const INR: FxQuote = { currency: 'INR', rate: 90, date: '2026-12-02' };

type Accounts = readonly (readonly [string, bigint])[];

function balancesOf(lamports: bigint, accounts: Accounts = []): WalletBalances {
  return { lamports, tokenAccounts: accounts.map(([mint, amount]) => ({ mint, amount })) };
}

/** A user with this in their wallet, and nothing in an AI allowance unless given. */
function wallet(
  lamports: bigint,
  accounts: Accounts = [],
  allowance: UserBalances['allowance'] = null,
): UserBalances {
  return { wallet: balancesOf(lamports, accounts), allowance };
}

function prices(entries: Record<string, Partial<UsdPrice> & { usdPrice: number }>): UsdPrices {
  return new Map(
    Object.entries(entries).map(([mint, price]) => [
      mint,
      { usdPrice: price.usdPrice, change24hPct: price.change24hPct ?? null },
    ]),
  );
}

const ALL_PRICED = prices({
  [SOL_MINT]: { usdPrice: 200 },
  [USDC_MINT]: { usdPrice: 1 },
  [USDT_MINT]: { usdPrice: 1 },
});

describe('buildHoldings: amounts', () => {
  it('lists SOL even when the wallet is empty, at a total of 0', () => {
    expect(buildHoldings(wallet(0n), ALL_PRICED, INR)).toEqual({
      currency: 'INR',
      fxDate: '2026-12-02',
      total: 0,
      change24hPct: null,
      partial: false,
      pricesUnavailable: false,
      tokens: [{ symbol: 'SOL', amount: '0', price: 18000, value: 0, change24hPct: null }],
      allowance: { state: 'none' },
    });
  });

  it('counts wrapped SOL as SOL', () => {
    const holdings = buildHoldings(
      wallet(1_000_000_000n, [[SOL_MINT, 500_000_000n]]),
      ALL_PRICED,
      USD,
    );
    expect(holdings.tokens).toEqual([
      { symbol: 'SOL', amount: '1.5', price: 200, value: 300, change24hPct: null },
    ]);
  });

  it('adds up several accounts of the same token', () => {
    const balances = wallet(0n, [
      [USDC_MINT, 1_000_000n],
      [USDC_MINT, 2_500_000n],
      [SOL_MINT, 1n],
      [SOL_MINT, 2n],
    ]);
    const holdings = buildHoldings(balances, ALL_PRICED, USD);
    expect(holdings.tokens.map((token) => [token.symbol, token.amount])).toEqual([
      ['SOL', '0.000000003'],
      ['USDC', '3.5'],
    ]);
  });

  it('ignores tokens outside the registry', () => {
    const balances = wallet(0n, [[BONK_MINT, 123_456_789n]]);
    const holdings = buildHoldings(balances, prices({ [BONK_MINT]: { usdPrice: 0.00002 } }), USD);
    expect(holdings.tokens.map((token) => token.symbol)).toEqual(['SOL']);
    expect(holdings.total).toBe(0);
  });

  it('lists USDC and USDT only when the wallet holds some', () => {
    const empty = wallet(5n, [
      [USDC_MINT, 0n],
      [USDT_MINT, 0n],
    ]);
    expect(buildHoldings(empty, ALL_PRICED, USD).tokens.map((token) => token.symbol)).toEqual([
      'SOL',
    ]);
    const held = wallet(0n, [[USDT_MINT, 1n]]);
    expect(buildHoldings(held, ALL_PRICED, USD).tokens.map((token) => token.symbol)).toEqual([
      'SOL',
      'USDT',
    ]);
  });

  it('keeps the registry order, whatever order the accounts come in', () => {
    const balances = wallet(1n, [
      [USDT_MINT, 1n],
      [USDC_MINT, 1n],
    ]);
    const symbols = buildHoldings(balances, ALL_PRICED, USD).tokens.map((token) => token.symbol);
    expect(symbols).toEqual(['SOL', 'USDC', 'USDT']);
  });

  it('keeps every digit of balances beyond 2^53 base units', () => {
    const balances = wallet(2n ** 53n + 1n, [
      [USDC_MINT, 2n ** 60n],
      [USDT_MINT, 2n ** 64n + 7n],
    ]);
    const amounts = buildHoldings(balances, ALL_PRICED, USD).tokens.map((token) => token.amount);
    expect(amounts).toEqual(['9007199.254740993', '1152921504606.846976', '18446744073709.551623']);
  });

  it('values a balance beyond 2^53 base units from its decimal amount', () => {
    const balances = wallet(0n, [[USDC_MINT, 2n ** 60n]]);
    const usdc = buildHoldings(balances, ALL_PRICED, USD).tokens[1];
    expect(usdc?.value).toBe(Number('1152921504606.846976'));
  });
});

describe('buildHoldings: values and total', () => {
  it('converts USD prices with the exchange rate', () => {
    const balances = wallet(2_000_000_000n, [[USDC_MINT, 10_000_000n]]);
    const holdings = buildHoldings(balances, ALL_PRICED, INR);
    expect(holdings.tokens).toEqual([
      { symbol: 'SOL', amount: '2', price: 18000, value: 36000, change24hPct: null },
      { symbol: 'USDC', amount: '10', price: 90, value: 900, change24hPct: null },
    ]);
    expect(holdings.total).toBe(36900);
    expect(holdings.partial).toBe(false);
  });

  it('leaves a token without a price out of the total, and says the total is partial', () => {
    const balances = wallet(1_000_000_000n, [[USDT_MINT, 5_000_000n]]);
    const holdings = buildHoldings(balances, prices({ [SOL_MINT]: { usdPrice: 200 } }), USD);
    expect(holdings.tokens[1]).toEqual({
      symbol: 'USDT',
      amount: '5',
      price: null,
      value: null,
      change24hPct: null,
    });
    expect(holdings.total).toBe(200);
    expect(holdings.partial).toBe(true);
  });

  it('has no total when the wallet holds tokens but none has a price', () => {
    const balances = wallet(1_000_000_000n, [[USDC_MINT, 1_000_000n]]);
    const holdings = buildHoldings(balances, new Map(), USD);
    expect(holdings.total).toBeNull();
    expect(holdings.change24hPct).toBeNull();
    expect(holdings.partial).toBe(true);
  });

  it('keeps an empty wallet at 0, not partial, even without a SOL price', () => {
    const holdings = buildHoldings(wallet(0n), new Map(), USD);
    expect(holdings.total).toBe(0);
    expect(holdings.partial).toBe(false);
    expect(holdings.tokens).toEqual([
      { symbol: 'SOL', amount: '0', price: null, value: null, change24hPct: null },
    ]);
  });

  it('is not partial when only an unheld SOL lacks a price', () => {
    const balances = wallet(0n, [[USDC_MINT, 2_000_000n]]);
    const holdings = buildHoldings(balances, prices({ [USDC_MINT]: { usdPrice: 1 } }), USD);
    expect(holdings.total).toBe(2);
    expect(holdings.partial).toBe(false);
  });
});

describe('buildHoldings: 24-hour change', () => {
  it("passes on each token's change", () => {
    const quotes = prices({ [SOL_MINT]: { usdPrice: 200, change24hPct: -3.25 } });
    const holdings = buildHoldings(wallet(1_000_000_000n), quotes, USD);
    expect(holdings.tokens[0]?.change24hPct).toBe(-3.25);
    expect(holdings.change24hPct).toBeCloseTo(-3.25, 10);
  });

  it('weights each token by its value a day ago', () => {
    // SOL is worth 110 now after +10%, so 100 a day ago; USDC is 50 both days.
    const quotes = prices({
      [SOL_MINT]: { usdPrice: 110, change24hPct: 10 },
      [USDC_MINT]: { usdPrice: 1, change24hPct: 0 },
    });
    const balances = wallet(1_000_000_000n, [[USDC_MINT, 50_000_000n]]);
    const holdings = buildHoldings(balances, quotes, USD);
    expect(holdings.change24hPct).toBeCloseTo((160 / 150 - 1) * 100, 10);
  });

  it('is unknown, never flat, when a held, priced token has no change', () => {
    const quotes = prices({
      [SOL_MINT]: { usdPrice: 120, change24hPct: 20 },
      [USDC_MINT]: { usdPrice: 1 },
    });
    const balances = wallet(1_000_000_000n, [[USDC_MINT, 100_000_000n]]);
    const holdings = buildHoldings(balances, quotes, USD);
    expect(holdings.tokens[1]?.change24hPct).toBeNull();
    expect(holdings.change24hPct).toBeNull();
  });

  it('is unknown for a SOL balance with a price but no 24-hour change', () => {
    const quotes = prices({ [SOL_MINT]: { usdPrice: 200 } });
    const holdings = buildHoldings(wallet(2_000_000_000n), quotes, USD);
    expect(holdings.tokens[0]).toMatchObject({ value: 400, change24hPct: null });
    expect(holdings.change24hPct).toBeNull();
  });

  it("ignores the missing change of a token that isn't held", () => {
    // SOL is always listed; at a balance of 0 its change says nothing about the wallet.
    const quotes = prices({
      [SOL_MINT]: { usdPrice: 200 },
      [USDC_MINT]: { usdPrice: 1, change24hPct: 0.5 },
    });
    const holdings = buildHoldings(wallet(0n, [[USDC_MINT, 1_000_000n]]), quotes, USD);
    expect(holdings.change24hPct).toBeCloseTo(0.5, 10);
  });

  it('is the same in any currency', () => {
    const quotes = prices({ [SOL_MINT]: { usdPrice: 200, change24hPct: 5 } });
    const inUsd = buildHoldings(wallet(1_000_000_000n), quotes, USD).change24hPct;
    const inInr = buildHoldings(wallet(1_000_000_000n), quotes, INR).change24hPct;
    expect(inInr).toBeCloseTo(inUsd ?? Number.NaN, 10);
  });

  it('ignores tokens without a price', () => {
    const quotes = prices({ [SOL_MINT]: { usdPrice: 200, change24hPct: 2 } });
    const balances = wallet(1_000_000_000n, [[USDT_MINT, 1_000_000_000n]]);
    expect(buildHoldings(balances, quotes, USD).change24hPct).toBeCloseTo(2, 10);
  });

  it.each([-100, -150, Number.NaN, Number.POSITIVE_INFINITY])(
    'treats an impossible change (%s) as unknown',
    (change) => {
      const quotes = prices({ [SOL_MINT]: { usdPrice: 200, change24hPct: change } });
      const holdings = buildHoldings(wallet(1_000_000_000n), quotes, USD);
      expect(holdings.tokens[0]?.change24hPct).toBeNull();
      expect(holdings.change24hPct).toBeNull();
    },
  );

  it('is null for an empty wallet, where there is nothing to compare', () => {
    const quotes = prices({ [SOL_MINT]: { usdPrice: 200, change24hPct: 4 } });
    expect(buildHoldings(wallet(0n), quotes, USD).change24hPct).toBeNull();
  });
});

describe('buildHoldings: the AI allowance', () => {
  /** SOL up 10% to 110, so 100 a day ago. USDC 1 both days. */
  const QUOTES = prices({
    [SOL_MINT]: { usdPrice: 110, change24hPct: 10 },
    [USDC_MINT]: { usdPrice: 1, change24hPct: 0 },
  });

  it('counts in the total and its change, and stays apart from what the wallet can send', () => {
    const allowance = balancesOf(500_000_000n, [
      [SOL_MINT, 500_000_000n],
      [USDC_MINT, 50_000_000n],
    ]);
    const holdings = buildHoldings(wallet(0n, [[USDC_MINT, 40_000_000n]], allowance), QUOTES, USD);
    expect(holdings.tokens).toEqual([
      { symbol: 'SOL', amount: '0', price: 110, value: 0, change24hPct: 10 },
      { symbol: 'USDC', amount: '40', price: 1, value: 40, change24hPct: 0 },
    ]);
    expect(holdings.allowance).toEqual({
      state: 'held',
      value: 160,
      tokens: [
        { symbol: 'SOL', amount: '1', price: 110, value: 110, change24hPct: 10 },
        { symbol: 'USDC', amount: '50', price: 1, value: 50, change24hPct: 0 },
      ],
    });
    expect(holdings.total).toBe(200);
    expect(holdings.change24hPct).toBeCloseTo((200 / 190 - 1) * 100, 10);
    expect(holdings.partial).toBe(false);
  });

  it('is worth the same in all, however the money is split between the two', () => {
    const all = buildHoldings(wallet(3_000_000_000n, [[USDC_MINT, 9_000_000n]]), QUOTES, INR);
    const split = buildHoldings(
      wallet(
        1_000_000_000n,
        [[USDC_MINT, 4_000_000n]],
        balancesOf(0n, [
          [SOL_MINT, 2_000_000_000n],
          [USDC_MINT, 5_000_000n],
        ]),
      ),
      QUOTES,
      INR,
    );
    expect(split.total).toBeCloseTo(all.total ?? Number.NaN, 8);
    expect(split.change24hPct).toBeCloseTo(all.change24hPct ?? Number.NaN, 8);
  });

  it('lists only what the allowance holds: no SOL at zero', () => {
    const allowance = balancesOf(0n, [[USDC_MINT, 1_000_000n]]);
    const holdings = buildHoldings(wallet(0n, [], allowance), QUOTES, USD);
    expect(holdings.allowance).toMatchObject({ state: 'held', tokens: [{ symbol: 'USDC' }] });
  });

  it.each([
    ['there is none', null],
    ['one is empty', balancesOf(0n, [[USDC_MINT, 0n]])],
    ['it holds only a token VoxSol does not support', balancesOf(0n, [[BONK_MINT, 5n]])],
  ])('is none when %s', (_label, allowance) => {
    const holdings = buildHoldings(wallet(1_000_000_000n, [], allowance), QUOTES, USD);
    expect(holdings.allowance).toEqual({ state: 'none' });
    expect(holdings.total).toBe(110);
  });

  it('says so when it could not be read, and values the wallet alone', () => {
    const holdings = buildHoldings(wallet(1_000_000_000n, [], 'unavailable'), QUOTES, USD);
    expect(holdings.allowance).toEqual({ state: 'unavailable' });
    expect(holdings.total).toBe(110);
  });

  it('makes the total partial when a token in it has no price', () => {
    const allowance = balancesOf(0n, [[USDT_MINT, 7_000_000n]]);
    const holdings = buildHoldings(wallet(1_000_000_000n, [], allowance), QUOTES, USD);
    expect(holdings.allowance).toEqual({
      state: 'held',
      value: null,
      tokens: [{ symbol: 'USDT', amount: '7', price: null, value: null, change24hPct: null }],
    });
    expect(holdings.total).toBe(110);
    expect(holdings.partial).toBe(true);
  });

  it('is what the total counts when the wallet itself is empty', () => {
    const allowance = balancesOf(0n, [[USDC_MINT, 3_000_000n]]);
    const holdings = buildHoldings(wallet(0n, [], allowance), QUOTES, USD);
    expect(holdings.total).toBe(3);
    expect(holdings.change24hPct).toBeCloseTo(0, 10);
  });

  it('keeps its exact amounts when prices are unavailable', () => {
    const allowance = balancesOf(0n, [[USDC_MINT, 3_000_001n]]);
    const holdings = buildUnpricedHoldings(wallet(0n, [], allowance), 'INR');
    expect(holdings.allowance).toEqual({
      state: 'held',
      value: null,
      tokens: [
        { symbol: 'USDC', amount: '3.000001', price: null, value: null, change24hPct: null },
      ],
    });
    // Something is held, so the total is unknown rather than 0.
    expect(holdings).toMatchObject({ total: null, partial: true, pricesUnavailable: true });
  });
});

describe('buildUnpricedHoldings', () => {
  it('keeps every balance, with no prices, values or changes, and says why', () => {
    const balances = wallet(2_000_000_000n, [[USDC_MINT, 10_000_000n]]);
    expect(buildUnpricedHoldings(balances, 'INR')).toEqual({
      currency: 'INR',
      fxDate: null,
      total: null,
      change24hPct: null,
      partial: true,
      pricesUnavailable: true,
      tokens: [
        { symbol: 'SOL', amount: '2', price: null, value: null, change24hPct: null },
        { symbol: 'USDC', amount: '10', price: null, value: null, change24hPct: null },
      ],
      allowance: { state: 'none' },
    });
  });

  it('keeps an empty wallet at a total of 0', () => {
    const holdings = buildUnpricedHoldings(wallet(0n), 'USD');
    expect(holdings).toMatchObject({ total: 0, partial: false, pricesUnavailable: true });
  });
});

describe('toDecimalString', () => {
  it.each([
    [0n, 9, '0'],
    [1n, 9, '0.000000001'],
    [1_000_000_000n, 9, '1'],
    [1_500_000_000n, 9, '1.5'],
    [123_456_789n, 6, '123.456789'],
    [100n, 2, '1'],
    [123n, 0, '123'],
    [0n, 0, '0'],
  ])('writes %s base units with %i decimals as %s', (raw, decimals, expected) => {
    expect(toDecimalString(raw, decimals)).toBe(expected);
  });

  it('refuses a negative balance', () => {
    expect(() => toDecimalString(-1n, 9)).toThrow(RangeError);
  });
});
