/**
 * The beta's tokens on Solana mainnet. The registry lives in @voxsol/intents,
 * the single source of truth for mints and decimals that the spoken preview
 * also reads, so a balance and a confirmation can never disagree on decimals.
 * These names stay so the rest of the app keeps its imports.
 */
export { isTokenSymbol as isKnownToken, TOKENS, type TokenInfo } from '@voxsol/intents/tokens';
