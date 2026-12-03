import type { TokenSymbol } from '@voxsol/intents';

export interface TokenInfo {
  /**
   * The mint whose balances and price this token reads. SOL is native, so it
   * is priced through wrapped SOL, and wrapped SOL balances count as SOL.
   */
  readonly mint: string;
  readonly decimals: number;
  /** Shown under the symbol. A brand name, the same in every language. */
  readonly name: string;
}

/**
 * The beta's tokens on Solana mainnet. Typed by TokenSymbol from
 * @voxsol/intents, so a symbol added there fails the build until it has a
 * mint, decimals and a name here. All three mints live under the classic
 * Token program, the only one the portfolio reads.
 */
export const TOKENS: Readonly<Record<TokenSymbol, TokenInfo>> = {
  SOL: { mint: 'So11111111111111111111111111111111111111112', decimals: 9, name: 'Solana' },
  USDC: { mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', decimals: 6, name: 'USD Coin' },
  USDT: { mint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', decimals: 6, name: 'Tether USD' },
};

/** True for a symbol the registry knows, such as one read back from an API response. */
export function isKnownToken(symbol: string): symbol is TokenSymbol {
  return Object.hasOwn(TOKENS, symbol);
}
