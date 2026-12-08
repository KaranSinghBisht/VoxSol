import { TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';
import type { SolUsdRange } from '@/features/chain/sol-usd-oracle';
import { rateToleranceFor } from './bounds';

/**
 * The browser's own bound on a swap's rate. Every price on the sheet is the
 * server's, and a hostile server could quote a poor rate through a pool it
 * controls and state it accurately; this catches it without the server:
 *
 * - SOL is valued at the price Pyth's on-chain feed states, read over this
 *   browser's own RPC (features/chain/sol-usd-oracle.ts), widened by the
 *   feed's confidence: the input at the low end, the output at the high
 *   end, so the feed's own uncertainty never refuses an honest quote.
 * - USDC and USDT are valued at exactly one dollar; the tolerance holds
 *   their compiled band (2%, features/send/rate-bands.ts).
 * - The guaranteed minimum's value must be at least the input's value less
 *   the pair's compiled tolerance (bounds.ts), or the swap is refused with
 *   its own reason. No feed reading means no swap involving SOL.
 *
 * Values are in 10^-17 dollars (base units times a price in 10^-8
 * dollars), all in bigints.
 */

export type RateVerdict = 'within' | 'out_of_bound' | 'oracle_needed';

/** A stablecoin's price in 10^-8 dollars: one dollar. */
const ONE_DOLLAR = 100_000_000n;

/** The value of `amount` base units of `token`, scaled to a common unit, at `solPrice` for SOL. */
function valueOf(token: TokenSymbol, amount: bigint, solPrice: bigint): bigint {
  const price = token === 'SOL' ? solPrice : ONE_DOLLAR;
  // Scale every token to 9 decimals so SOL (9) and the stablecoins (6) compare.
  const scale = 10n ** BigInt(9 - TOKENS[token].decimals);
  return amount * scale * price;
}

export interface RateQuestion {
  readonly from: TokenSymbol;
  readonly to: TokenSymbol;
  /** Base units of `from` offered. */
  readonly amount: bigint;
  /** Base units of `to` the transaction guarantees. */
  readonly minimum: bigint;
}

/**
 * Whether the minimum is within the pair's tolerance of the input's value
 * at the oracle's price; `oracle_needed` when SOL is involved and there is
 * no usable reading.
 */
export function checkRate(question: RateQuestion, sol: SolUsdRange | null): RateVerdict {
  const involvesSol = question.from === 'SOL' || question.to === 'SOL';
  if (involvesSol && sol === null) return 'oracle_needed';
  const low = sol?.low ?? ONE_DOLLAR;
  const high = sol?.high ?? ONE_DOLLAR;
  const given = valueOf(question.from, question.amount, low);
  const received = valueOf(question.to, question.minimum, high);
  const tolerance = rateToleranceFor(question.from, question.to);
  return received * 10_000n >= given * (10_000n - tolerance) ? 'within' : 'out_of_bound';
}
