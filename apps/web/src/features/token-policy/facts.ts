import { TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';

/** The classic SPL Token program: no extensions, so no permanent delegate, fee or hook is possible. */
export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
/** Token-2022, where a mint can carry extensions such as a permanent delegate. */
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

/** What a mint account says about who controls the token. */
export interface MintFacts {
  /** The program that owns the mint account. */
  readonly program: string;
  readonly decimals: number;
  /** Who can create more of the token, or null if nobody can. */
  readonly mintAuthority: string | null;
  /** Who can freeze any holder's token account, or null if nobody can. */
  readonly freezeAuthority: string | null;
  /** Token-2022 extension names, sorted; empty under the classic Token program. */
  readonly extensions: readonly string[];
  /** Token-2022: who can move or burn tokens out of any account. */
  readonly permanentDelegate: string | null;
  /** Token-2022: the program every transfer runs, or null when none is set. */
  readonly transferHookProgram: string | null;
  /** Token-2022: the transfer fee in basis points taking effect next, or null without the extension. */
  readonly transferFeeBasisPoints: number | null;
}

export interface TokenPolicyEntry {
  /** The company that issues the token, for warnings; null when nobody does (SOL). */
  readonly issuer: string | null;
  /** The mint as recorded on 7 Dec 2026. A refresh job compares it with the chain (check-facts.ts). */
  readonly facts: MintFacts;
}

const CLASSIC = { program: TOKEN_PROGRAM, extensions: [] } as const;
const NO_2022_CONTROLS = {
  permanentDelegate: null,
  transferHookProgram: null,
  transferFeeBasisPoints: null,
} as const;

/**
 * The beta tokens' recorded facts, read from Solana mainnet on 7 Dec 2026
 * with getAccountInfo (jsonParsed, finalized) through the public RPC at
 * api.mainnet-beta.solana.com, slots 478,542,832 to 478,542,835. All three
 * mint accounts are 82 bytes and owned by the classic Token program, so none
 * can have a permanent delegate, a transfer fee or a transfer hook.
 *
 * - SOL: https://explorer.solana.com/address/So11111111111111111111111111111111111111112
 *   Wrapped SOL's mint: no mint authority, no freeze authority. Native SOL
 *   itself has no issuer and nothing can freeze it.
 * - USDC: https://explorer.solana.com/address/EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v
 *   Mint authority BJE5MMbqXjVwjAF7oxwPYXnTXDyspzZyt4vwenNw5ruG, freeze
 *   authority 7dGbd2QZcCKcTndnHcTL8q7SMVXAkp688NTQYwrRCrar. Circle's USDC
 *   Terms (circle.com/legal/usdc-terms, updated 15 Oct 2026, section 13):
 *   "Circle reserves the right to block the transfer of USDC to and from an
 *   address on chain" and may "freeze associated USDC (temporarily or
 *   permanently)".
 * - USDT: https://explorer.solana.com/address/Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB
 *   Mint and freeze authority both Q6XprfkF8RQQKoQVG33xT88H7wi8Uk1B1CC7YAs69Gi.
 *   Tether's Terms of Service (tether.to/en/legal, updated 26 Feb 2026,
 *   sections 2, 8 and 16) let it "freeze any Tether Tokens held by you" and
 *   blacklist addresses.
 *
 * Under the classic Token program a freeze authority can freeze and thaw a
 * holder's account but can't move or burn its tokens, so neither issuer can
 * take tokens out of a wallet on chain.
 */
export const TOKEN_POLICY: Readonly<Record<TokenSymbol, TokenPolicyEntry>> = Object.freeze({
  SOL: {
    issuer: null,
    facts: {
      ...CLASSIC,
      ...NO_2022_CONTROLS,
      decimals: TOKENS.SOL.decimals,
      mintAuthority: null,
      freezeAuthority: null,
    },
  },
  USDC: {
    issuer: 'Circle',
    facts: {
      ...CLASSIC,
      ...NO_2022_CONTROLS,
      decimals: TOKENS.USDC.decimals,
      mintAuthority: 'BJE5MMbqXjVwjAF7oxwPYXnTXDyspzZyt4vwenNw5ruG',
      freezeAuthority: '7dGbd2QZcCKcTndnHcTL8q7SMVXAkp688NTQYwrRCrar',
    },
  },
  USDT: {
    issuer: 'Tether',
    facts: {
      ...CLASSIC,
      ...NO_2022_CONTROLS,
      decimals: TOKENS.USDT.decimals,
      mintAuthority: 'Q6XprfkF8RQQKoQVG33xT88H7wi8Uk1B1CC7YAs69Gi',
      freezeAuthority: 'Q6XprfkF8RQQKoQVG33xT88H7wi8Uk1B1CC7YAs69Gi',
    },
  },
});
