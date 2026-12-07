import type { TokenSymbol } from '@voxsol/intents/tokens';
import { JupiterError } from './errors';
import type { SignerRole } from './order-signers';
import type { CheckedSwap } from './pair';
import { rateMicros } from './primitives';

/**
 * Jupiter's own fee on an /order swap, for the preview. VoxSol takes no fee:
 * it never sends `referralAccount` or `referralFee`, and refuses any order
 * whose response says a referral or other integrator fee is being taken.
 *
 * From the docs (7 Dec 2026, https://developers.jup.ag/docs/swap/order-and-execute.md#fees):
 * - `platformFee` is Jupiter's platform fee: its amount, rate and mint. The
 *   rate is 0 bps between stablecoins and 2 bps between SOL and a stablecoin.
 * - `feeBps` is the total rate charged: the platform fee plus "additional
 *   charges, such as gasless support cost recoup". The one extra the docs
 *   name is the gas Jupiter's sponsor pays and recoups, so a total above the
 *   platform rate is accepted only when that sponsor pays the network fee.
 * - With a referral, Jupiter takes 20% of the integrator's fee and charges no
 *   separate platform fee, and the response names the `referralAccount`.
 */
export interface RoutingFee {
  /** The one mint the fee is collected in: the swap's input or output. */
  readonly mint: string;
  readonly symbol: TokenSymbol;
  /** Jupiter's platform fee as stated: rate in basis points (an exact decimal) and amount. */
  readonly platform: { readonly bps: string; readonly amount: bigint };
  /**
   * The total the user bears. Its amount is the platform amount when the
   * two rates match; otherwise null, because the docs don't fix the base
   * (input or output, before or after the fee), so the preview states the
   * rate instead of a number that could be wrong.
   */
  readonly total: { readonly bps: string; readonly amount: bigint | null };
}

interface PlatformFeeFields {
  readonly amount: bigint;
  readonly feeBps: string;
  readonly feeMint?: string | undefined;
}

export interface FeeFields {
  readonly referralAccount?: string | null | undefined;
  readonly feeMint?: string | undefined;
  readonly feeBps: string;
  readonly platformFee?: PlatformFeeFields | null | undefined;
}

/**
 * The routing fee to show, or null when the order charges none. Throws
 * 'integrator_fee' for a referral; 'unexplained_fee' for a total above the
 * platform rate unless Jupiter's gas sponsor pays the network fee; and
 * 'fee_unreadable' when a fee is charged but its amount or mint can't be
 * stated, or a rate and its amount disagree about whether there is a fee.
 */
export function routingFee(
  fields: FeeFields,
  swap: CheckedSwap,
  networkFeePayer: SignerRole,
): RoutingFee | null {
  // An empty string names no account, so only a non-empty one counts.
  if ((fields.referralAccount ?? '') !== '') {
    throw new JupiterError('integrator_fee', { detail: 'a referral account is set' });
  }
  const total = rateMicros(fields.feeBps);
  const platform = fields.platformFee ?? null;
  if (platform === null) {
    if (total === 0n) return null;
    throw new JupiterError('fee_unreadable', { detail: 'no fee amount' });
  }
  const platformRate = rateMicros(platform.feeBps);
  checkRates(total, platformRate, platform.amount, networkFeePayer);
  if (total === 0n) return null;
  const token = feeToken(fields.feeMint, platform.feeMint, swap);
  return {
    ...token,
    platform: { bps: platform.feeBps, amount: platform.amount },
    total: { bps: fields.feeBps, amount: total === platformRate ? platform.amount : null },
  };
}

function checkRates(
  total: bigint,
  platformRate: bigint,
  platformAmount: bigint,
  networkFeePayer: SignerRole,
): void {
  if (platformRate > total) {
    throw new JupiterError('fee_unreadable', { detail: 'platform rate above the total' });
  }
  // A rate with no amount would be shown as a free swap; an amount with no rate is unexplained.
  if (platformRate > 0n !== platformAmount > 0n) {
    throw new JupiterError('fee_unreadable', { detail: 'platform rate and amount disagree' });
  }
  if (total > platformRate && networkFeePayer !== 'jupiter_gas_sponsor') {
    throw new JupiterError('unexplained_fee', { detail: 'total rate above the platform rate' });
  }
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
