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
 * basis points of the input's value, on top of Jupiter's stated routing fee
 * (already capped by MAX_ROUTING_FEE_BPS and shown on the sheet) and, for a
 * pair with SOL, the oracle's own confidence (rate-bound.ts). A hostile
 * server that receives the signed transaction can deliver exactly the
 * floor, so this margin is the most it could take unseen: anything beyond
 * has to show as a fee. 100 bps with SOL, 30 between USDC and USDT. The
 * cost: in a volatile minute, or when Jupiter's own slippage on a pair is
 * wider than this, honest quotes are refused (README).
 */
export const SOL_RATE_MARGIN_BPS = 100n;
export const STABLE_RATE_MARGIN_BPS = 30n;

/**
 * How far below Jupiter's own minimum the sheet's "at least" is, in basis
 * points. What gets signed is often a quote fetched after the passkey (a
 * transaction lives about half a minute), and without this room half of
 * those would be a hair worse than the figure approved, each asking for
 * another passkey. Eight quotes over 70 seconds (11 Dec 2026) moved up to 9
 * with SOL and 0.3 between USDC and USDT. Nothing is given away: what
 * arrives is what Jupiter delivers, and only the promise is lower.
 */
export const SOL_DRIFT_BPS = 10n;
export const STABLE_DRIFT_BPS = 2n;

/** The minimum the sheet promises: Jupiter's floor, less this pair's drift. */
export function promisedMinimum(
  pair: { readonly from: TokenSymbol; readonly to: TokenSymbol },
  minimum: bigint,
): bigint {
  const drift = pair.from === 'SOL' || pair.to === 'SOL' ? SOL_DRIFT_BPS : STABLE_DRIFT_BPS;
  return minimum - (minimum * drift) / 10_000n;
}

/** The sheet shows the minimum's gap to the oracle's rate when it is over this. */
export const ORACLE_GAP_SHOWN_BPS = 100n;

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
