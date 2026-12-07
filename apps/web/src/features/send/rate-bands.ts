import type { TokenSymbol } from '@voxsol/intents/tokens';

/**
 * What the browser accepts from VoxSol's server when the user types an
 * amount in rupees or dollars: constants compiled into the bundle, so a
 * hacked server can't widen them. Without them the server's price alone
 * would decide how much leaves, and the preview's "about" figure, priced
 * the same way, would agree with it (a SOL price at the cap band's floor of
 * $1 turns "₹500 of SOL" into 10 SOL that reads "about ₹500").
 *
 * So a rupee or dollar amount is allowed only for a token pegged to the US
 * dollar, whose price the bundle knows to within a cent or two, and the
 * rupee rate must sit in a band around today's. SOL is sent by its own
 * amount only. The follow-up that lifts this limit (features/send/README.md):
 * read a price on chain over the browser's own RPC.
 */

/** The tokens an amount in rupees or dollars may be sent in. */
export const CURRENCY_TOKENS = ['USDC', 'USDT'] as const satisfies readonly TokenSymbol[];

export interface Band {
  readonly min: number;
  readonly max: number;
}

/**
 * US dollars per USDC or USDT. Both have held within a cent of $1 outside
 * rare depegs (USDC fell to $0.87 for a weekend in March 2023); a price
 * outside this band makes the conversion refuse, and the user can still
 * type the amount in the token.
 */
export const STABLE_USD_BAND: Band = Object.freeze({ min: 0.98, max: 1.02 });

/**
 * Rupees per US dollar. The ECB's rate through Frankfurter was 92.50 on
 * 1 Dec 2026 (PLAN.md section 3, limits/beta-cap.ts). The band allows
 * about 13% below and 13% above (80 to 105): wider than the rupee moves in
 * a year, narrow enough that a lying server can shift a rupee amount by at
 * most that much. Revisit if the rate nears either end.
 */
export const INR_PER_USD_ACCEPTED: Band = Object.freeze({ min: 80, max: 105 });

export function inBand(value: number | null, band: Band): boolean {
  return value !== null && Number.isFinite(value) && value >= band.min && value <= band.max;
}

/** Whether an amount in rupees or dollars may be sent in `token`. */
export function takesCurrencyAmount(token: TokenSymbol): boolean {
  return (CURRENCY_TOKENS as readonly TokenSymbol[]).includes(token);
}
