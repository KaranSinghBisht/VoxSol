import { FEE_CAP_LAMPORTS } from '@/features/limits/sol-reserve';

/**
 * The outer bounds a send's check runs with, in lamports: constants of the
 * app, never figures from a server. The user hears the exact fee and
 * deposit the browser's own simulation observes (preview.ts); these only
 * bound what the check lets through, and the check binds the transaction to
 * the same bytes that are signed.
 */

/** The most a send's network fee (base and priority) may be: the limits' fee cap, 0.001 SOL. */
export const SEND_FEE_CEILING = FEE_CAP_LAMPORTS;

/**
 * The most opening the recipient's token account may cost. Rent for a
 * 165-byte token account was 2,039,280 lamports for years; mainnet read
 * 1,488,440 on 4 Dec 2026 (packages/solana/src/jupiter/order-fees.ts). The
 * older, higher figure stays safe if rent moves back; a SOL send opens no
 * account and gets 0.
 */
export const MAX_RECIPIENT_ACCOUNT_DEPOSIT = 2_039_280n;
