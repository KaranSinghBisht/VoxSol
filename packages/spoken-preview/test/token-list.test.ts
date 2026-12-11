import { TOKEN_SYMBOLS, TOKENS } from '@voxsol/intents';
import { describe, expect, it } from 'vitest';
import {
  TICKERS,
  WRAPPED_SOL_MINT,
  createDescriber,
  defaultTokenList,
  describeBalanceDiff,
  formatTokenAmount,
  tokenAmountToWords,
  type BalanceDiff,
  type TokenAmount,
  type TokenListEntry,
} from '../src/index';
import { FEE, MUMMY, PAPA_ADDRESS, SWAP, UNKNOWN_MINT, inr, mintOf, out } from './fixtures';

const bonk = (): TokenListEntry => ({
  mint: UNKNOWN_MINT,
  symbol: 'BONK',
  decimals: 5,
  spoken: { en: 'Bonk', hi: 'बोंक' },
});

const sol = (): TokenListEntry => ({
  mint: WRAPPED_SOL_MINT,
  symbol: 'SOL',
  decimals: 9,
  spoken: { en: 'Sol', hi: 'सोल' },
});

const sendBonk = (fee: BalanceDiff['networkFee']): BalanceDiff => ({
  movements: [
    {
      mint: UNKNOWN_MINT,
      baseUnits: 100_000n,
      direction: 'out',
      value: null,
      counterparty: MUMMY,
    },
  ],
  networkFee: fee,
});

describe('custom token list: checked when the describer is made', () => {
  it('refuses a value that is not an array', () => {
    const bad = 'BONK' as unknown as readonly TokenListEntry[];
    expect(() => createDescriber(bad)).toThrow(TypeError);
  });

  it('refuses an empty list', () => {
    expect(() => createDescriber([])).toThrow(RangeError);
  });

  it('refuses a mint that is not a string', () => {
    const entry = { ...bonk(), mint: 1 } as unknown as TokenListEntry;
    expect(() => createDescriber([entry])).toThrow(TypeError);
  });

  it('refuses a mint that is not a Solana address', () => {
    expect(() => createDescriber([{ ...bonk(), mint: 'not-a-mint' }])).toThrow(RangeError);
  });

  it('refuses a ticker that is not a string', () => {
    const entry = { ...bonk(), symbol: 1 } as unknown as TokenListEntry;
    expect(() => createDescriber([entry])).toThrow(TypeError);
  });

  it.each(['', 'BO NK', 'BO-NK', '1BONK', 'A'.repeat(11)])('refuses the ticker %j', (symbol) => {
    expect(() => createDescriber([{ ...bonk(), symbol }])).toThrow(RangeError);
  });

  it('keeps the case of a ticker such as cbBTC', () => {
    const describer = createDescriber([{ ...bonk(), symbol: 'cbBTC' }]);
    const amount = { mint: UNKNOWN_MINT, baseUnits: 100_000n };
    expect(describer.formatTokenAmount(amount)).toBe('1 cbBTC');
  });

  it('refuses decimals that are not a number', () => {
    const entry = { ...bonk(), decimals: '5' } as unknown as TokenListEntry;
    expect(() => createDescriber([entry])).toThrow(TypeError);
  });

  it.each([-1, 1.5, 19])('refuses %s decimals', (decimals) => {
    expect(() => createDescriber([{ ...bonk(), decimals }])).toThrow(RangeError);
  });

  it('refuses two entries for one mint', () => {
    expect(() => createDescriber([bonk(), { ...bonk(), symbol: 'DOGE' }])).toThrow(
      /two entries for one mint/,
    );
  });

  it.each(['BONK', 'bonk', 'BoNK'])('refuses two entries for one ticker, as %s', (symbol) => {
    const second = { ...bonk(), mint: mintOf('USDC'), symbol };
    expect(() => createDescriber([bonk(), second])).toThrow(/two entries for one ticker/);
  });

  it.each(['SOL', 'sol', 'Sol'])('refuses the ticker %s on any mint but wrapped SOL', (symbol) => {
    expect(() => createDescriber([{ ...bonk(), symbol }])).toThrow(/ticker SOL/);
  });

  it('refuses wrapped SOL with other decimals or another ticker', () => {
    expect(() => createDescriber([{ ...sol(), decimals: 6 }])).toThrow(/9 decimals/);
    expect(() => createDescriber([{ ...sol(), symbol: 'WSOL' }])).toThrow(/ticker SOL/);
  });

  it('refuses a spoken name that is not a string', () => {
    const entry = { ...bonk(), spoken: { en: 'Bonk', hi: 1 } } as unknown as TokenListEntry;
    expect(() => createDescriber([entry])).toThrow(TypeError);
  });

  it('refuses a spoken name with a digit', () => {
    expect(() => createDescriber([{ ...bonk(), spoken: { en: 'Bonk 2', hi: 'बोंक' } }])).toThrow(
      RangeError,
    );
  });

  it('refuses a spoken name long enough to hide an address', () => {
    expect(() =>
      createDescriber([{ ...bonk(), spoken: { en: 'A'.repeat(32), hi: 'बोंक' } }]),
    ).toThrow(/address/);
  });

  it('refuses a spoken name longer than 40 letters even when it is not an address', () => {
    expect(() =>
      createDescriber([{ ...bonk(), spoken: { en: 'l'.repeat(41), hi: 'बोंक' } }]),
    ).toThrow(RangeError);
  });
});

describe('custom token list: the same rules after it is made', () => {
  it('reads 100,000 base units of a 5-decimal mint as one token', () => {
    const describer = createDescriber([bonk()]);
    const amount = { mint: UNKNOWN_MINT, baseUnits: 100_000n };
    expect(describer.formatTokenAmount(amount)).toBe('1 BONK');
    expect(describer.tokenAmountToWords(amount, 'en', 'up')).toBe('one Bonk');
    expect(describer.tokenAmountToWords(amount, 'hi', 'down')).toBe('एक बोंक');
  });

  it('accepts 0 decimals and 18 decimals, the ends of the range', () => {
    const dust = createDescriber([
      { mint: PAPA_ADDRESS, symbol: 'DUST', decimals: 0, spoken: { en: 'Dust', hi: 'डस्ट' } },
    ]);
    const edge = createDescriber([
      { mint: PAPA_ADDRESS, symbol: 'EDGE', decimals: 18, spoken: { en: 'Edge', hi: 'एज' } },
    ]);
    expect(dust.formatTokenAmount({ mint: PAPA_ADDRESS, baseUnits: 5n })).toBe('5 DUST');
    expect(edge.formatTokenAmount({ mint: PAPA_ADDRESS, baseUnits: 1n })).toBe(
      `0.${'0'.repeat(17)}1 EDGE`,
    );
  });

  it('says the list in a full preview, and a zero fee does not need SOL', () => {
    const describer = createDescriber([bonk()]);
    const diff = sendBonk({ lamports: 0n, value: null });
    expect(describer.describeBalanceDiff(diff, 'en', 'text')).toBe(
      'You send 1 BONK (price unavailable) to Mummy (7xKX…gAsU). No network fee.',
    );
    expect(describer.describeBalanceDiff(diff, 'hi', 'text')).toBe(
      'आप Mummy (7xKX…gAsU) को 1 BONK (कीमत उपलब्ध नहीं) भेजेंगे। कोई नेटवर्क फ़ीस नहीं लगेगी।',
    );
    expect(describer.describeBalanceDiff(diff, 'en', 'speech')).toBe(
      'You send one Bonk, price unavailable, to Mummy. No network fee.',
    );
  });

  it('names a deposit with the list symbol on screen and the spoken name aloud', () => {
    const describer = createDescriber([bonk(), sol()]);
    const diff: BalanceDiff = {
      ...sendBonk({ lamports: 0n, value: null }),
      accountDeposit: { lamports: 1000n, value: null, holder: 'recipient', mint: UNKNOWN_MINT },
    };
    expect(describer.describeBalanceDiff(diff, 'en', 'text')).toContain(
      "Opening Mummy's BONK account",
    );
    expect(describer.describeBalanceDiff(diff, 'en', 'speech')).toContain(
      "Opening Mummy's Bonk account",
    );
  });

  it('refuses a non-zero fee when the list has no wrapped SOL', () => {
    const describer = createDescriber([bonk()]);
    expect(() => describer.describeBalanceDiff(sendBonk(FEE), 'en', 'text')).toThrow(
      /network fee is read as SOL/,
    );
  });

  it('refuses a mint the list does not name', () => {
    const describer = createDescriber([bonk()]);
    expect(() => describer.formatTokenAmount({ mint: mintOf('USDC'), baseUnits: 1n })).toThrow(
      RangeError,
    );
  });

  it('refuses a symbol or decimals passed on a call', () => {
    const describer = createDescriber([bonk()]);
    const withDecimals = { mint: UNKNOWN_MINT, baseUnits: 100_000n, decimals: 9 } as TokenAmount;
    const withSymbol = { mint: UNKNOWN_MINT, baseUnits: 100_000n, symbol: 'SOL' } as TokenAmount;
    expect(() => describer.formatTokenAmount(withDecimals)).toThrow(TypeError);
    expect(() => describer.tokenAmountToWords(withSymbol, 'en', 'up')).toThrow(TypeError);
  });

  it('keeps the decimals read when the list was made', () => {
    const entry = {
      mint: UNKNOWN_MINT,
      symbol: 'BONK',
      decimals: 5,
      spoken: { en: 'Bonk', hi: 'बोंक' },
    };
    const describer = createDescriber([entry]);
    entry.decimals = 9;
    expect(describer.formatTokenAmount({ mint: UNKNOWN_MINT, baseUnits: 100_000n })).toBe('1 BONK');
  });

  it('reads decimals once, so a getter cannot change them', () => {
    let reads = 0;
    let decimals = 5;
    const entry = {
      mint: UNKNOWN_MINT,
      symbol: 'BONK',
      get decimals() {
        reads += 1;
        const current = decimals;
        decimals = 9;
        return current;
      },
      spoken: { en: 'Bonk', hi: 'बोंक' },
    };
    const describer = createDescriber([entry]);
    expect(reads).toBe(1);
    expect(describer.formatTokenAmount({ mint: UNKNOWN_MINT, baseUnits: 100_000n })).toBe('1 BONK');
  });
});

describe('custom token list: the built-in list is unchanged', () => {
  it('exports the wrapped SOL mint the fee is read as', () => {
    expect(WRAPPED_SOL_MINT).toBe(TOKENS.SOL.mint);
    expect(TOKENS.SOL.decimals).toBe(9);
  });

  it('copies SOL, USDC and USDT with the registry decimals and spoken names', () => {
    expect(defaultTokenList()).toEqual(
      TOKEN_SYMBOLS.map((symbol) => ({
        mint: TOKENS[symbol].mint,
        symbol,
        decimals: TOKENS[symbol].decimals,
        spoken: { en: TICKERS[symbol].en, hi: TICKERS[symbol].hi },
      })),
    );
  });

  it('says the same words as the built-in functions', () => {
    const builtin = createDescriber(defaultTokenList());
    const usdc: BalanceDiff = {
      movements: [out('USDC', 1_000_000n, inr(88.5), MUMMY)],
      networkFee: FEE,
    };
    const deposit: BalanceDiff = {
      movements: [out('USDC', 1_500_000n, inr(130), MUMMY)],
      networkFee: FEE,
      accountDeposit: {
        lamports: 1_488_440n,
        value: inr(0.11),
        holder: 'recipient',
        mint: mintOf('USDC'),
      },
    };
    const feeOnly: BalanceDiff = { movements: [], networkFee: { lamports: 1n, value: null } };
    for (const diff of [usdc, SWAP, deposit, feeOnly]) {
      for (const lang of ['en', 'hi'] as const) {
        for (const mode of ['text', 'speech'] as const) {
          expect(builtin.describeBalanceDiff(diff, lang, mode)).toBe(
            describeBalanceDiff(diff, lang, mode),
          );
        }
      }
    }
    const amount = { mint: mintOf('SOL'), baseUnits: 1_000_010_000_000n };
    expect(builtin.formatTokenAmount(amount)).toBe(formatTokenAmount(amount));
    expect(builtin.tokenAmountToWords(amount, 'hi', 'up')).toBe(
      tokenAmountToWords(amount, 'hi', 'up'),
    );
  });

  it('does not teach the built-in functions a mint from a custom list', () => {
    createDescriber([bonk()]);
    expect(() => formatTokenAmount({ mint: UNKNOWN_MINT, baseUnits: 100_000n })).toThrow(
      RangeError,
    );
    expect(() => describeBalanceDiff(sendBonk(FEE), 'en', 'text')).toThrow(RangeError);
  });

  it('keeps USDC at 6 decimals when BONK is added beside the built-in list', () => {
    const describer = createDescriber([...defaultTokenList(), bonk()]);
    expect(describer.formatTokenAmount({ mint: mintOf('USDC'), baseUnits: 1_000_000n })).toBe(
      '1 USDC',
    );
    expect(describer.formatTokenAmount({ mint: UNKNOWN_MINT, baseUnits: 100_000n })).toBe('1 BONK');
  });
});
