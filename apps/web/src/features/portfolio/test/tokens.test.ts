import { isAddress } from '@solana/kit';
import { TOKEN_SYMBOLS } from '@voxsol/intents';
import { describe, expect, it } from 'vitest';
import { isKnownToken, TOKENS } from '../tokens';

describe('TOKENS', () => {
  it('has an entry for every symbol @voxsol/intents supports, and no other', () => {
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

  it('uses valid addresses and distinct mints', () => {
    const mints = Object.values(TOKENS).map((token) => token.mint);
    expect(mints.every((mint) => isAddress(mint))).toBe(true);
    expect(new Set(mints).size).toBe(mints.length);
  });
});

describe('isKnownToken', () => {
  it.each(['SOL', 'USDC', 'USDT'])('knows %s', (symbol) => {
    expect(isKnownToken(symbol)).toBe(true);
  });

  it.each(['sol', 'BONK', '', 'toString', '__proto__'])('does not know %j', (symbol) => {
    expect(isKnownToken(symbol)).toBe(false);
  });
});
