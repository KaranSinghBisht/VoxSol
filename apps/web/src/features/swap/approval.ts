import type { Address } from '@solana/kit';
import type { Amount } from '@voxsol/intents';
import { TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';
import type { SwapApproval } from '@voxsol/solana/verify';
import type { SolUsdPrice } from '@/features/chain/sol-usd-oracle';
import { NO_PRICES, resolveSendAmount, type PriceSnapshot } from '@/features/send/amount';
import {
  inBand,
  INR_PER_USD_ACCEPTED,
  STABLE_USD_BAND,
  takesCurrencyAmount,
} from '@/features/send/rate-bands';
import {
  ceilBps,
  feeOverBound,
  feePercentOf,
  promisedMinimum,
  SWAP_DEPOSIT_CEILING,
  SWAP_FEE_CEILING,
} from './bounds';
import type { SwapFacts } from './contract';
import { checkRate } from './rate-bound';

/** What the user chose: the token given, the token got, and the amount as typed. */
export interface SwapChoice {
  readonly from: TokenSymbol;
  readonly to: TokenSymbol;
  readonly amount: Amount;
}

/** What differs between the server's quote and the user's choice, or the transaction itself. */
export const SWAP_MISMATCHES = ['token', 'amount', 'quote', 'fee_mint', 'payer'] as const;
export type SwapMismatch = (typeof SWAP_MISMATCHES)[number];

/** Why the browser itself won't take this quote, before any check. */
export type ApprovalRefusal =
  | { readonly kind: 'mismatch'; readonly mismatch: SwapMismatch }
  | { readonly kind: 'valuation'; readonly reason: 'token_not_pegged' | 'rate_out_of_band' }
  /** Jupiter's total fee is over the app's bound; the figure is the browser's own reading. */
  | { readonly kind: 'fee'; readonly feePercent: string }
  /** The minimum is worse than the rate checked against allows (SOL's price, or a dollar each), or there is none. */
  | {
      readonly kind: 'rate';
      readonly reason: 'out_of_bound' | 'out_of_bound_stable' | 'oracle_needed';
    };

export type SwapApprovalOutcome =
  | { readonly ok: true; readonly approval: SwapApproval }
  | { readonly ok: false; readonly refusal: ApprovalRefusal };

const refuse = (refusal: ApprovalRefusal): SwapApprovalOutcome => ({ ok: false, refusal });

/** Why a rupee or dollar amount can't be converted here, or null for a token amount or a good one. */
function valuationRefusal(choice: SwapChoice, prices: PriceSnapshot): ApprovalRefusal | null {
  const { unit } = choice.amount;
  if (unit === 'token') return null;
  if (!takesCurrencyAmount(choice.from)) return { kind: 'valuation', reason: 'token_not_pegged' };
  const out = { kind: 'valuation', reason: 'rate_out_of_band' } as const;
  if (!inBand(prices.usdPrices[choice.from], STABLE_USD_BAND)) return out;
  return unit === 'inr' && !inBand(prices.inrPerUsd, INR_PER_USD_ACCEPTED) ? out : null;
}

/** The fee's rate held to the bound; the mint, when charged, must be one of the pair's. */
function feeOf(choice: SwapChoice, facts: SwapFacts): number | ApprovalRefusal {
  const fee = facts.routingFee;
  if (fee === null) return 0;
  const mints: readonly string[] = [TOKENS[choice.from].mint, TOKENS[choice.to].mint];
  if (!mints.includes(fee.mint)) return { kind: 'mismatch', mismatch: 'fee_mint' };
  const percent = feePercentOf(fee.bps);
  if (feeOverBound(fee.bps) || percent === null) return { kind: 'fee', feePercent: percent ?? '0' };
  return ceilBps(fee.bps) ?? { kind: 'fee', feePercent: percent };
}

/**
 * What the sheet promises: the quote's minimum, less room for the price to
 * move before the signature (bounds.ts). A quote that replaces one the user
 * has just approved (`atLeast`) promises no less than that one did, as long
 * as its own minimum covers it.
 */
function promised(choice: SwapChoice, minimum: bigint, atLeast: bigint): bigint {
  const lowered = promisedMinimum(choice, minimum);
  return lowered < atLeast && atLeast <= minimum ? atLeast : lowered;
}

/**
 * The approval the browser checks Jupiter's transaction against, and the
 * one the user approves (PLAN.md section 2, "What you approve is what gets
 * signed"). Built from the user's input (the pair and the amount as
 * typed), the registry and the session's wallet, and the app's compiled
 * ceilings. Two figures come from the quote, and each is bounded before it
 * is signed: the routing fee here, within the app's fee bound, and the
 * minimum after the check, against the oracle's rate (rateOf). The server's pair and amount are only compared; a rupee or
 * dollar amount converts only for USDC or USDT under the compiled bands.
 */
export function swapApprovalFor(
  choice: SwapChoice,
  wallet: Address,
  quote: { readonly facts: SwapFacts; readonly prices: PriceSnapshot },
  atLeast = 0n,
): SwapApprovalOutcome {
  const { facts } = quote;
  if (facts.from !== choice.from || facts.to !== choice.to) {
    return refuse({ kind: 'mismatch', mismatch: 'token' });
  }
  const valuation = valuationRefusal(choice, quote.prices);
  if (valuation !== null) return refuse(valuation);
  const prices = choice.amount.unit === 'token' ? NO_PRICES : quote.prices;
  const amount = resolveSendAmount(choice.amount, choice.from, prices);
  if (!amount.ok || amount.baseUnits !== BigInt(facts.amount)) {
    return refuse({ kind: 'mismatch', mismatch: 'amount' });
  }
  const minimum = BigInt(facts.minimum);
  if (minimum > BigInt(facts.quoted)) return refuse({ kind: 'mismatch', mismatch: 'quote' });
  const fee = feeOf(choice, facts);
  if (typeof fee !== 'number') return refuse(fee);
  return {
    ok: true,
    approval: {
      kind: 'swap',
      wallet,
      input: { token: choice.from, maxAmount: amount.baseUnits },
      output: { token: choice.to, minAmount: promised(choice, minimum, atLeast) },
      maxFeesAndTips: SWAP_FEE_CEILING,
      maxAccountDeposit: SWAP_DEPOSIT_CEILING,
      maxRoutingFeeBps: fee,
    },
  };
}

/**
 * The approval's minimum against the oracle's rate (rate-bound.ts): the
 * refusal when it sits too far below, and the gap either way, for the
 * sheet. Read after the check, from a node at least as far along.
 */
export function rateOf(
  approval: SwapApproval,
  sol: SolUsdPrice | null,
): { readonly refusal: ApprovalRefusal | null; readonly gapBps: bigint | null } {
  const reading = checkRate(
    {
      from: approval.input.token,
      to: approval.output.token,
      amount: approval.input.maxAmount,
      minimum: approval.output.minAmount,
      feeBps: approval.maxRoutingFeeBps,
    },
    sol,
  );
  if (reading.verdict === 'within') return { refusal: null, gapBps: reading.gapBps };
  const withSol = approval.input.token === 'SOL' || approval.output.token === 'SOL';
  const reason = withSol ? reading.verdict : 'out_of_bound_stable';
  return { refusal: { kind: 'rate', reason }, gapBps: reading.gapBps };
}

/** What a quote costs the wallet besides the swap itself, from this browser's own simulation. */
export interface SwapCost {
  readonly walletPays: boolean;
  /** SOL that leaves the wallet: the network fee, any tip, and the input when it is SOL. */
  readonly solOut: bigint;
  /** What opening the wallet's own token accounts puts into them. */
  readonly deposit: bigint;
}

/**
 * Whether a fresh quote is worse than the one on the sheet (the re-quote
 * rule): a lower minimum, a higher fee rate, another input, more SOL out or
 * more put into new accounts, or the wallet now paying a network fee
 * someone else paid. Only then does the sheet ask for a new tap.
 */
export function worseThan(
  next: SwapApproval,
  shown: SwapApproval,
  cost: { readonly next: SwapCost; readonly shown: SwapCost },
): boolean {
  if (next.output.minAmount < shown.output.minAmount) return true;
  if (next.maxRoutingFeeBps > shown.maxRoutingFeeBps) return true;
  if (cost.next.solOut > cost.shown.solOut || cost.next.deposit > cost.shown.deposit) return true;
  return (
    next.input.maxAmount !== shown.input.maxAmount ||
    (cost.next.walletPays && !cost.shown.walletPays)
  );
}
