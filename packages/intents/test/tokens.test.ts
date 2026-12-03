import { describe, expect, it } from 'vitest';
import {
  TOKEN_SYMBOLS,
  TOKENS,
  TokenSymbol,
  baseUnitsToDecimal,
  isSolanaAddress,
  isTokenSymbol,
  resolveBaseUnits,
  tokenForMint,
} from '../src/index';

describe('TOKEN_SYMBOLS', () => {
  it('cannot be changed at run time, so no lookup can meet a symbol without an entry', () => {
    expect(Object.isFrozen(TOKEN_SYMBOLS)).toBe(true);
    expect(() => {
      (TOKEN_SYMBOLS as unknown as string[]).push('BONK');
    }).toThrow(TypeError);
  });
});

describe('TOKENS: the registry', () => {
  it('has an entry for every symbol, and no other', () => {
    expect(Object.keys(TOKENS).sort()).toEqual([...TOKEN_SYMBOLS].sort());
  });

  it('names the mainnet mints and decimals', () => {
    expect(TOKENS).toEqual({
      SOL: { mint: 'So11111111111111111111111111111111111111112', decimals: 9, name: 'Solana' },
      USDC: {
        mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
        decimals: 6,
        name: 'USD Coin',
      },
      USDT: {
        mint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
        decimals: 6,
        name: 'Tether USD',
      },
    });
  });

  it('uses valid, distinct mint addresses', () => {
    const mints = TOKEN_SYMBOLS.map((symbol) => TOKENS[symbol].mint);
    expect(mints.every(isSolanaAddress)).toBe(true);
    expect(new Set(mints).size).toBe(mints.length);
  });

  it('cannot be changed at run time', () => {
    expect(Object.isFrozen(TOKENS)).toBe(true);
    for (const symbol of TOKEN_SYMBOLS) expect(Object.isFrozen(TOKENS[symbol])).toBe(true);
    expect(() => {
      Object.assign(TOKENS.USDC, { decimals: 9 });
    }).toThrow(TypeError);
    expect(TOKENS.USDC.decimals).toBe(6);
  });

  it('lists the same symbols the intent schemas accept', () => {
    expect(TokenSymbol.options).toEqual([...TOKEN_SYMBOLS]);
  });
});

describe('tokenForMint', () => {
  it.each(TOKEN_SYMBOLS)('round-trips %s through its mint', (symbol) => {
    expect(tokenForMint(TOKENS[symbol].mint)).toBe(symbol);
  });

  it.each([
    ['BONK, a real mint outside the registry', 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'],
    ['the USDC mint with one character changed', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1w'],
    ['the USDC mint in lower case', TOKENS.USDC.mint.toLowerCase()],
    ['the USDC mint with a trailing space', `${TOKENS.USDC.mint} `],
    ['a symbol instead of a mint', 'USDC'],
    ['an empty string', ''],
  ])('returns null for %s', (_label, mint) => {
    expect(tokenForMint(mint)).toBeNull();
  });
});

describe('isTokenSymbol', () => {
  it.each(TOKEN_SYMBOLS)('knows %s', (symbol) => {
    expect(isTokenSymbol(symbol)).toBe(true);
  });

  it.each(['sol', 'BONK', '', 'toString', '__proto__'])('does not know %j', (symbol) => {
    expect(isTokenSymbol(symbol)).toBe(false);
  });
});

describe('the registry decimals resolve amounts exactly', () => {
  it.each<[string, string, bigint]>([
    ['SOL', '1.5', 1_500_000_000n],
    ['USDC', '1.5', 1_500_000n],
    ['USDT', '0.000001', 1n],
  ])('resolves %s %s to %s base units and back', (symbol, value, baseUnits) => {
    const { decimals } = TOKENS[symbol as TokenSymbol];
    expect(resolveBaseUnits(value, decimals)).toEqual({ ok: true, baseUnits });
    expect(baseUnitsToDecimal(baseUnits, decimals)).toBe(value);
  });

  it('refuses a USDC amount finer than one base unit', () => {
    expect(resolveBaseUnits('0.0000001', TOKENS.USDC.decimals)).toEqual({
      ok: false,
      reason: 'too_precise',
    });
  });
});
