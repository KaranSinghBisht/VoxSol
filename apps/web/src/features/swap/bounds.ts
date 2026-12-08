import type { TokenSymbol } from '@voxsol/intents/tokens';
import { FEE_CAP_LAMPORTS } from '@/features/limits/sol-reserve';

/**
 * The bounds compiled into the app for a swap, the same in the browser and
 * on the server. Changing one is a reviewed commit, never a setting.
 */

/**
 * The most the user may bear in Jupiter's routing fee, whoever collects it:
 * Jupiter's platform fee, any gas it recovers on a "gasless" order, any
 * fee a market maker's quote states. 300 basis points, 3% of the swap.
 * Jupiter's own fee is 0 to 2 bps on the beta pairs; the costliest gasless
 * order (about USD 10, opening a token account) recovers about 2.15 bps per
 * dollar of SOL's price (packages/solana/src/jupiter/README.md, "Fees"),
 * so about 130 bps at SOL's 8 Dec price of USD 60. An order above it is
 * refused with the figure, on the server and again in the browser.
 */
export const MAX_ROUTING_FEE_BPS = 300;

/** The most the wallet may pay in network fees and tips on one swap: the reserve rule's fee cap. */
export const SWAP_FEE_CEILING = FEE_CAP_LAMPORTS;

/**
 * The most the wallet may put into opening its own token accounts on one
 * swap: two token accounts at 2,039,280 lamports each (the output's, and a
 * wrapped SOL account a route may leave open).
 */
export const SWAP_DEPOSIT_CEILING = 4_078_560n;

/**
 * How far below the oracle's rate a swap's guaranteed minimum may sit, in
 * basis points of the input's value (rate-bound.ts). It covers Jupiter's
 * slippage (at most 300 bps by the client's own cap, usually under 50),
 * its fee and a gasless recovery inside MAX_ROUTING_FEE_BPS, and a stable
 * coin inside its compiled band of 2%. Between USDC and USDT, where no
 * volatile price is involved, it is tighter.
 */
export const RATE_TOLERANCE_BPS = 500n;
export const STABLE_RATE_TOLERANCE_BPS = 300n;

/** The tolerance for a pair: tighter when SOL is on neither side. */
export function rateToleranceFor(from: TokenSymbol, to: TokenSymbol): bigint {
  return from === 'SOL' || to === 'SOL' ? RATE_TOLERANCE_BPS : STABLE_RATE_TOLERANCE_BPS;
}

const BPS_PATTERN = /^(0|[1-9][0-9]{0,4})(?:\.([0-9]{1,6}))?$/;

/**
 * A fee rate written as Jupiter states it ("2", "2.5"), in millionths of a
 * basis point, or null when it isn't one.
 */
export function bpsMicros(bps: string): bigint | null {
  const match = BPS_PATTERN.exec(bps);
  if (match === null) return null;
  const [, whole = '0', fraction = ''] = match;
  return BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, '0'));
}

/** The whole basis points a rate rounds up to: what the checker binds the route's fee to. */
export function ceilBps(bps: string): number | null {
  const micros = bpsMicros(bps);
  if (micros === null) return null;
  return Number((micros + 999_999n) / 1_000_000n);
}

/** A rate as a percentage with two decimals, rounded up, for a refusal: "3.50". */
export function feePercentOf(bps: string): string | null {
  const micros = bpsMicros(bps);
  if (micros === null) return null;
  // Hundredths of a percent are basis points: round the micros up to whole ones.
  const whole = (micros + 999_999n) / 1_000_000n;
  return `${(whole / 100n).toString()}.${(whole % 100n).toString().padStart(2, '0')}`;
}

/** Whether a stated rate is above the app's bound (or isn't a rate at all). */
export function feeOverBound(bps: string): boolean {
  const micros = bpsMicros(bps);
  return micros === null || micros > BigInt(MAX_ROUTING_FEE_BPS) * 1_000_000n;
}
