import type { TokenSymbol } from '@voxsol/intents/tokens';
import { JupiterError } from './errors';
import type { CheckedSwap } from './pair';

/**
 * Jupiter's own fee on an /order swap, for the preview. VoxSol takes no fee:
 * it never sends `referralAccount` or `referralFee`, and refuses any order
 * whose response says a referral or other integrator fee is being taken.
 *
 * From the docs (7 Dec 2026, https://developers.jup.ag/docs/swap/order-and-execute.md#fees):
 * - `platformFee` is Jupiter's platform fee: its amount, rate and mint. The
 *   rate is 0 bps between stablecoins and 2 bps between SOL and a stablecoin.
 * - `feeBps` is the total rate charged: the platform fee plus extras "such as
 *   gasless support cost recoup", so it can exceed `platformFee.feeBps` only
 *   on a gasless order.
 * - With a referral, Jupiter takes 20% of the integrator's fee and charges no
 *   separate platform fee, and the response names the `referralAccount`.
 */
export interface RoutingFee {
  readonly mint: string;
  readonly symbol: TokenSymbol;
  /** Jupiter's platform fee, in base units of `mint`. */
  readonly amount: bigint;
  /** Jupiter's platform fee rate. */
  readonly platformBps: number;
  /**
   * The total rate charged. Above `platformBps` only on a gasless order,
   * where the difference pays for the gas Jupiter sponsors; the API gives
   * no amount for that part.
   */
  readonly totalBps: number;
}

interface PlatformFeeFields {
  readonly amount: bigint;
  readonly feeBps: number;
  readonly feeMint?: string | undefined;
}

export interface FeeFields {
  readonly referralAccount?: string | null | undefined;
  readonly feeMint?: string | undefined;
  readonly feeBps: number;
  readonly platformFee?: PlatformFeeFields | null | undefined;
}

/**
 * The routing fee to show, or null when the order charges none. Throws
 * 'integrator_fee' for a referral, 'unexplained_fee' for a rate above the
 * platform fee on an order that isn't gasless, and 'fee_unreadable' when a
 * fee is charged but its amount or mint can't be stated.
 */
export function routingFee(
  fields: FeeFields,
  swap: CheckedSwap,
  gasless: boolean,
): RoutingFee | null {
  // An empty string names no account, so only a non-empty one counts.
  const referral = fields.referralAccount ?? '';
  if (referral !== '') {
    throw new JupiterError('integrator_fee', { detail: 'a referral account is set' });
  }
  const platform = fields.platformFee ?? null;
  if (platform === null) {
    if (fields.feeBps === 0) return null;
    throw new JupiterError('fee_unreadable', { detail: 'no fee amount' });
  }
  const platformBps = platform.feeBps;
  if (platformBps > fields.feeBps) {
    throw new JupiterError('fee_unreadable', { detail: 'platform rate above the total' });
  }
  if (fields.feeBps > platformBps && !gasless) {
    throw new JupiterError('unexplained_fee', { detail: 'total rate above the platform rate' });
  }
  if (fields.feeBps === 0 && platform.amount === 0n) return null;
  const token = feeToken(fields.feeMint, platform.feeMint, swap);
  return { ...token, amount: platform.amount, platformBps, totalBps: fields.feeBps };
}

/** The fee's mint, which must be stated, consistent, and one of the swap's two mints. */
function feeToken(
  feeMint: string | undefined,
  platformMint: string | undefined,
  swap: CheckedSwap,
): { mint: string; symbol: TokenSymbol } {
  const mint = feeMint ?? platformMint;
  if (mint === undefined) throw new JupiterError('fee_unreadable', { detail: 'no fee mint' });
  if (platformMint !== undefined && platformMint !== mint) {
    throw new JupiterError('fee_unreadable', { detail: 'two fee mints' });
  }
  if (mint === swap.input.mint) return { mint, symbol: swap.input.symbol };
  if (mint === swap.output.mint) return { mint, symbol: swap.output.symbol };
  throw new JupiterError('fee_unreadable', { detail: 'fee in a third mint' });
}
