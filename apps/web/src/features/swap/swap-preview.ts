import { address, type Address } from '@solana/kit';
import { TOKENS } from '@voxsol/intents/tokens';
import { describeBalanceDiff, type BalanceDiff, type Language } from '@voxsol/spoken-preview';
import type { ObservedChange } from '@voxsol/solana/observe';
import { toBalanceDiff } from '@voxsol/solana/verify';
import { valuationOf, type PriceSnapshot } from '@/features/send/amount';

/**
 * The license (clause 2.3) requires the API used to be named on screen:
 * "Jupiter Ultra" for /order (packages/solana/src/jupiter/order-facts.ts).
 */
export const SWAP_ENGINE = 'Jupiter Ultra';

/** The preview of one swap: on screen, in words to speak, and the diff both come from. */
export interface SwapPreview {
  readonly text: string;
  readonly speech: string;
  readonly diff: BalanceDiff;
}

export interface PreviewFacts {
  readonly to: keyof typeof TOKENS;
  /** The minimum the user approves: what arrives is said as "at least" this. */
  readonly minimum: bigint;
  /** Jupiter's fee as stated: its mint, rate and, when known, amount (the contract's RoutingFeeFacts). */
  readonly routingFee: {
    readonly mint: string;
    readonly bps: string;
    readonly amount: string | null;
  } | null;
}

/**
 * The preview of a swap from what a simulation observed: what leaves, the
 * minimum that arrives, Jupiter's routing fee when it is an amount, the
 * network fee and any deposit, each valued in rupees "about". Sentences come
 * from @voxsol/spoken-preview; a fee stated only as a rate is shown on the
 * sheet beside it. Null when the library refuses the input.
 */
export function buildSwapPreview(
  observed: ObservedChange,
  facts: PreviewFacts,
  prices: PriceSnapshot,
  lang: Language,
): SwapPreview | null {
  const valueOf = (mint: Address, baseUnits: bigint) => valuationOf(mint, baseUnits, prices);
  const fee = facts.routingFee;
  const routingFee =
    fee === null || fee.amount === null || fee.amount === '0'
      ? undefined
      : {
          mint: address(fee.mint),
          baseUnits: BigInt(fee.amount),
          value: valueOf(address(fee.mint), BigInt(fee.amount)),
        };
  const context = {
    kind: 'swap' as const,
    venue: SWAP_ENGINE,
    output: { mint: address(TOKENS[facts.to].mint), minimum: facts.minimum },
    ...(routingFee === undefined ? {} : { routingFee }),
  };
  const diff = toBalanceDiff(observed, context, valueOf);
  try {
    return {
      diff,
      text: describeBalanceDiff(diff, lang, 'text'),
      speech: describeBalanceDiff(diff, lang, 'speech'),
    };
  } catch {
    // The library refuses only input it won't read out; the caller refuses the swap.
    return null;
  }
}

/** Whether two previews would show and say the same thing. */
export function samePreview(a: SwapPreview, b: SwapPreview): boolean {
  return a.text === b.text && a.speech === b.speech;
}
