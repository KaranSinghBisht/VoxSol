import { TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';
import { JupiterError } from './errors';
import type { NetworkFees } from './order-signers';
import type { CheckedSwap } from './pair';
import { rateMicros } from './primitives';

/**
 * Jupiter's own fee on an /order swap, for the preview. VoxSol takes no fee:
 * it never sends `referralAccount` or `referralFee`, and refuses any order
 * whose response says a referral or other integrator fee is being taken.
 *
 * From the docs (7 Dec 2026, https://developers.jup.ag/docs/swap/order-and-execute.md#fees
 * and https://developers.jup.ag/docs/swap/advanced/gasless.md):
 * - `platformFee` is Jupiter's platform fee: its amount, rate and mint. The
 *   rate is 0 bps between stablecoins, 2 bps between SOL and a stablecoin,
 *   10 bps for most pairs and 50 bps for tokens under a day old.
 * - `feeBps` is the total rate charged: the platform fee plus "additional
 *   charges, such as gasless support cost recoup" (their example: 5 bps
 *   plus 7 bps of recoup). So a total above the platform rate is accepted
 *   only on a gasless order, within `MAX_TOTAL_FEE_BPS`, and, where the
 *   fee is in SOL and the lamports are stated, only as large as a recoup of
 *   the gas someone else paid.
 * - With a referral, Jupiter takes 20% of the integrator's fee and charges no
 *   separate platform fee, and the response names the `referralAccount`.
 */

/**
 * The most an order may charge in total, platform fee and recoup together:
 * 200 bps (2%). The docs' highest platform fee is 50 bps (new tokens; the
 * beta's pairs pay 0 or 2), and the costliest recoup they describe is gas
 * plus a new token account's rent. At the smallest gasless trade (about
 * USD 10), one account's rent of about 0.0015 SOL is roughly 110 bps; 200
 * covers that with room, and anything above it is no fee the docs describe.
 */
export const MAX_TOTAL_FEE_BPS = 200n;

/**
 * The extra above the platform fee may be worth at most this many times
 * the lamports others paid for the user. Jupiter's lamport figures are
 * estimates, so the bound is loose; it catches an extra that is plainly
 * not a recoup, not a rounding difference.
 */
export const MAX_RECOUP_MULTIPLE = 2n;

const MICROS_PER_BPS = 1_000_000n;
const BPS_PER_WHOLE = 10_000n;

/** What the user bears in total: an amount, or only a rate when the docs don't fix the base. */
export type TotalFee =
  | { readonly kind: 'amount'; readonly bps: string; readonly amount: bigint }
  | { readonly kind: 'rate_only'; readonly bps: string };

export interface RoutingFee {
  /** The one mint the fee is collected in: the swap's input or output. */
  readonly mint: string;
  readonly symbol: TokenSymbol;
  /** Jupiter's platform fee as stated: rate in basis points (an exact decimal) and amount. */
  readonly platform: { readonly bps: string; readonly amount: bigint };
  /**
   * The total. 'amount' when the total rate equals the platform rate (the
   * amount is the platform amount); otherwise 'rate_only', because the docs
   * don't say whether the rate applies to the input or the output, before
   * or after the fee, so the preview must state the rate.
   */
  readonly total: TotalFee;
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
 * The routing fee to show, or null when no rate applies. Throws
 * 'integrator_fee' for a referral; 'unexplained_fee' for a total above the
 * platform rate on an order that isn't gasless, or one worth plainly more
 * than the gas it recoups; 'fee_too_high' above `MAX_TOTAL_FEE_BPS`; and
 * 'fee_unreadable' when a fee is charged but its amount or mint can't be
 * stated, or a rate and its amount disagree about whether there is a fee.
 */
export function routingFee(
  fields: FeeFields,
  swap: CheckedSwap,
  networkFees: NetworkFees,
): RoutingFee | null {
  // An empty string names no account, so only a non-empty one counts.
  if ((fields.referralAccount ?? '') !== '') {
    throw new JupiterError('integrator_fee', { detail: 'a referral account is set' });
  }
  const total = rateMicros(fields.feeBps);
  if (total > MAX_TOTAL_FEE_BPS * MICROS_PER_BPS) {
    throw new JupiterError('fee_too_high', { detail: 'total rate above the cap' });
  }
  const platform = fields.platformFee ?? null;
  if (platform === null) {
    if (total === 0n) return null;
    throw new JupiterError('fee_unreadable', { detail: 'no fee amount' });
  }
  const platformRate = rateMicros(platform.feeBps);
  checkRates(total, platformRate, platform.amount, networkFees.gasless);
  if (total === 0n) return null;
  const token = feeToken(fields.feeMint, platform.feeMint, swap);
  if (total > platformRate) checkRecoup(total - platformRate, token.mint, swap, networkFees);
  return {
    ...token,
    platform: { bps: platform.feeBps, amount: platform.amount },
    total:
      total === platformRate
        ? { kind: 'amount', bps: fields.feeBps, amount: platform.amount }
        : { kind: 'rate_only', bps: fields.feeBps },
  };
}

function checkRates(
  total: bigint,
  platformRate: bigint,
  platformAmount: bigint,
  gasless: boolean,
): void {
  if (platformRate > total) {
    throw new JupiterError('fee_unreadable', { detail: 'platform rate above the total' });
  }
  // A rate with no amount would be shown as a free swap; an amount with no rate is unexplained.
  if (platformRate > 0n !== platformAmount > 0n) {
    throw new JupiterError('fee_unreadable', { detail: 'platform rate and amount disagree' });
  }
  if (total > platformRate && !gasless) {
    throw new JupiterError('unexplained_fee', { detail: 'total rate above the platform rate' });
  }
}

/**
 * Where the fee is in SOL and the lamports others paid are all stated, the
 * extra rate, valued on the SOL side of the swap, must be within
 * `MAX_RECOUP_MULTIPLE` of those lamports. A fee in a stablecoin can't be
 * valued in lamports without a price, so only `MAX_TOTAL_FEE_BPS` bounds it.
 */
function checkRecoup(
  extraMicros: bigint,
  feeMint: string,
  swap: CheckedSwap,
  networkFees: NetworkFees,
): void {
  if (feeMint !== TOKENS.SOL.mint) return;
  const sponsored = sponsoredLamports(networkFees);
  if (sponsored === null) return;
  const base = feeMint === swap.input.mint ? swap.input.amount : swap.output.quoted;
  const extraLamports = (base * extraMicros) / (BPS_PER_WHOLE * MICROS_PER_BPS);
  if (extraLamports > sponsored * MAX_RECOUP_MULTIPLE) {
    throw new JupiterError('unexplained_fee', { detail: 'the extra is more than a recoup' });
  }
}

/** The lamports someone other than the taker pays, or null if any of them is unstated. */
function sponsoredLamports(networkFees: NetworkFees): bigint | null {
  let sum = 0n;
  for (const fee of [networkFees.signature, networkFees.priority, networkFees.rent]) {
    if (fee.payer === 'taker' || fee.payer === 'unstated') continue;
    if (fee.lamports === null) return null;
    sum += fee.lamports;
  }
  return sum;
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
