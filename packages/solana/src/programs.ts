import type { Address } from '@solana/kit';

/**
 * The programs the checker knows by address. Plain constants, so importing
 * one runs no code. Checked against each program's published client or IDL
 * on 7 Dec 2026 (sources in README.md).
 */
export const SYSTEM_PROGRAM = '11111111111111111111111111111111' as Address;
export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA' as Address;
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb' as Address;
export const ASSOCIATED_TOKEN_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL' as Address;
export const COMPUTE_BUDGET_PROGRAM = 'ComputeBudget111111111111111111111111111111' as Address;
/** Jupiter's aggregator (Metis routes), whose IDL is stored on chain. */
export const JUPITER_AGGREGATOR_V6 = 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4' as Address;
/** Jupiter's order engine, which settles JupiterZ (RFQ) fills against a market maker. */
export const JUPITER_ORDER_ENGINE = '61DFfeTKM7trxYcPQCM78bJ794ddZprZpAwAnLiwTpYH' as Address;
/**
 * Jupiter's gas sponsor: "The sponsor wallet gasTzr94Pmp4Gf8vknQnqxeYxdgwFjbgdJa4msYRpnB is
 * added as a secondary signer" of automatically gasless orders, and it can pay
 * the rent of a JupiterZ taker's output account
 * (https://developers.jup.ag/docs/swap/advanced/gasless.md, read 7 Dec 2026).
 * The Jupiter client keeps the same address as JUPITER_GAS_SPONSOR in
 * src/jupiter/order-signers.ts; the two must match.
 */
export const JUPITER_GAS_SPONSOR = 'gasTzr94Pmp4Gf8vknQnqxeYxdgwFjbgdJa4msYRpnB' as Address;
