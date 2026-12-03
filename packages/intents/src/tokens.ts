/**
 * The token registry: the only place that says which tokens the beta
 * supports, their mints on Solana mainnet and their decimals. This module has
 * no dependencies, so `@voxsol/intents/tokens` can be used without zod.
 */

/**
 * Tokens the beta supports. Adding a symbol here adds it to every intent
 * schema and to the JSON Schemas the model sees, and fails to compile until
 * it has an entry in TOKENS and a spoken name in @voxsol/spoken-preview.
 */
export const TOKEN_SYMBOLS = Object.freeze(['SOL', 'USDC', 'USDT'] as const);

export type TokenSymbol = (typeof TOKEN_SYMBOLS)[number];

export interface TokenInfo {
  /**
   * The mint whose balances and price this token reads. SOL is native, so it
   * is priced through wrapped SOL, and wrapped SOL balances count as SOL.
   */
  readonly mint: string;
  /** The mint's decimals: one token is 10 to this power base units. */
  readonly decimals: number;
  /** Shown under the symbol. A brand name, the same in every language. */
  readonly name: string;
}

/**
 * The beta's tokens on Solana mainnet. All three mints live under the
 * classic Token program. Frozen, so no caller can change a mint or its
 * decimals at run time.
 */
export const TOKENS: Readonly<Record<TokenSymbol, TokenInfo>> = Object.freeze({
  SOL: Object.freeze({
    mint: 'So11111111111111111111111111111111111111112',
    decimals: 9,
    name: 'Solana',
  }),
  USDC: Object.freeze({
    mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    decimals: 6,
    name: 'USD Coin',
  }),
  USDT: Object.freeze({
    mint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
    decimals: 6,
    name: 'Tether USD',
  }),
});

/** True for a symbol the registry knows, such as one read back from an API response. */
export function isTokenSymbol(symbol: string): symbol is TokenSymbol {
  return Object.hasOwn(TOKENS, symbol);
}

/** The symbol of the token whose mint is `mint`, or null for a mint the beta does not support. */
export function tokenForMint(mint: string): TokenSymbol | null {
  return TOKEN_SYMBOLS.find((symbol) => TOKENS[symbol].mint === mint) ?? null;
}
