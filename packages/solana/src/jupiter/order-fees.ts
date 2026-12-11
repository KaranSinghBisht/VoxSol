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
 * - `platformFee` is Jupiter's platform fee: its rate, its mint and, by the
 *   docs, its amount, which the live API has stopped sending (read 11 Dec
 *   2026). The rate is 0 bps between stablecoins, 2 bps between SOL and a
 *   stablecoin, 10 bps for most pairs and 50 bps for tokens under a day old.
 * - `feeBps` is the total rate charged: the platform fee plus "additional
 *   charges, such as gasless support cost recoup" (their example: 5 bps
 *   plus 7 bps of recoup). Jupiter recoups what its own gas sponsor pays,
 *   not what a market maker pays. So a total above the platform rate is
 *   accepted only on a gasless order where the sponsor pays something; where
 *   the fee is in SOL and the sponsor's lamports are stated, the extra may be
 *   worth at most `MAX_RECOUP_MULTIPLE` times them; and no total may pass
 *   `MAX_TOTAL_FEE_BPS`, an outer sanity limit.
 * - With a referral, Jupiter takes 20% of the integrator's fee and charges no
 *   separate platform fee, and the response names the `referralAccount`.
 */

/**
 * An outer sanity limit on the total rate, 2,500 bps (25%), for what the
 * lamport bound can't value: a fee in a stablecoin, or unstated lamports.
 * The costliest ordinary gasless order is the smallest one (about USD 10,
 * the docs' minimum) that creates a token account: rent of 2,039,280
 * lamports plus up to about 110,000 of fees, some 2,150,000 lamports. As a
 * share of USD 10 that is about 2.15 bps for each US dollar of SOL's price,
 * so 2,500 bps refuses no such order until SOL passes about USD 1,160,
 * about sixteen times its price of USD 73 on 1 Dec 2026. (Mainnet rent read
 * 1,488,440 lamports on 4 Dec; the higher figure is used to stay safe.)
 */
export const MAX_TOTAL_FEE_BPS = 2_500n;

/**
 * The extra above the platform fee may be worth at most this many times
 * the lamports Jupiter's gas sponsor pays for the user. It scales with the
 * order, so SOL's price doesn't move it. Jupiter's lamport figures are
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
  /** Jupiter's platform fee as stated: rate in basis points (an exact decimal) and amount, if given. */
  readonly platform: { readonly bps: string; readonly amount: bigint | null };
  /**
   * The total. 'amount' when Jupiter states the platform fee's amount and the
   * total rate equals the platform rate; otherwise 'rate_only', because the
   * docs don't say whether the rate applies to the input or the output,
   * before or after the fee, so the preview must state the rate.
   */
  readonly total: TotalFee;
}

interface PlatformFeeFields {
  readonly amount?: bigint | undefined;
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
 * platform rate on an order that isn't gasless, where the sponsor pays
 * nothing, or worth plainly more than what the sponsor pays;
 * 'fee_too_high' above `MAX_TOTAL_FEE_BPS`; and
 * 'fee_unreadable' when a fee is charged but its rate or mint can't be
 * stated, or a rate and a stated amount disagree about whether there is a fee.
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
    throw new JupiterError('fee_unreadable', { detail: 'no platform fee' });
  }
  const platformRate = rateMicros(platform.feeBps);
  const amount = platform.amount ?? null;
  checkRates(total, platformRate, amount, networkFees.gasless);
  if (total === 0n) return null;
  const token = feeToken(fields.feeMint, platform.feeMint, swap);
  if (total > platformRate) checkRecoup(total - platformRate, token.mint, swap, networkFees);
  return {
    ...token,
    platform: { bps: platform.feeBps, amount },
    total:
      amount !== null && total === platformRate
        ? { kind: 'amount', bps: fields.feeBps, amount }
        : { kind: 'rate_only', bps: fields.feeBps },
  };
}

function checkRates(
  total: bigint,
  platformRate: bigint,
  platformAmount: bigint | null,
  gasless: boolean,
): void {
  if (platformRate > total) {
    throw new JupiterError('fee_unreadable', { detail: 'platform rate above the total' });
  }
  // A rate on an amount of zero would be shown as a free swap; an amount with no rate is unexplained.
  if (platformAmount !== null && platformRate > 0n !== platformAmount > 0n) {
    throw new JupiterError('fee_unreadable', { detail: 'platform rate and amount disagree' });
  }
  if (total > platformRate && !gasless) {
    throw new JupiterError('unexplained_fee', { detail: 'total rate above the platform rate' });
  }
}

/**
 * The extra is a recoup of what Jupiter's gas sponsor pays, so the sponsor
 * must pay at least one of the fees; a market maker's costs are not
 * recouped and don't count. Where the fee is in SOL and the sponsor's
 * lamports are all stated, the extra, valued on the SOL side of the swap,
 * must be within `MAX_RECOUP_MULTIPLE` of them. A fee in a stablecoin can't
 * be valued in lamports without a price, so only `MAX_TOTAL_FEE_BPS` bounds it.
 */
function checkRecoup(
  extraMicros: bigint,
  feeMint: string,
  swap: CheckedSwap,
  networkFees: NetworkFees,
): void {
  const fees = [networkFees.signature, networkFees.priority, networkFees.rent];
  const sponsor = fees.filter((fee) => fee.payer === 'jupiter_gas_sponsor');
  if (sponsor.length === 0) {
    throw new JupiterError('unexplained_fee', { detail: 'the sponsor pays nothing to recoup' });
  }
  if (feeMint !== TOKENS.SOL.mint) return;
  let sponsored = 0n;
  for (const fee of sponsor) {
    if (fee.lamports === null) return;
    sponsored += fee.lamports;
  }
  const base = feeMint === swap.input.mint ? swap.input.amount : swap.output.quoted;
  const extraLamports = (base * extraMicros) / (BPS_PER_WHOLE * MICROS_PER_BPS);
  if (extraLamports > sponsored * MAX_RECOUP_MULTIPLE) {
    throw new JupiterError('unexplained_fee', { detail: 'the extra is more than a recoup' });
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
