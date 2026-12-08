import { TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';
import type { SolUsdPrice } from '@/features/chain/sol-usd-oracle';
import { SOL_RATE_MARGIN_BPS, STABLE_RATE_MARGIN_BPS } from './bounds';

/**
 * The browser's own bound on a swap's rate. Every price on the sheet is the
 * server's, and a hostile server could quote a poor rate through a pool it
 * controls, state it accurately, and deliver exactly the floor; this
 * catches it without the server:
 *
 * - SOL is valued at the price Pyth's on-chain feed states, read over this
 *   browser's own RPC (features/chain/sol-usd-oracle.ts); USDC and USDT at
 *   exactly one dollar.
 * - The guaranteed minimum's value may sit below the input's by at most
 *   Jupiter's stated routing fee (capped and shown), plus a compiled margin
 *   (bounds.ts: 100 bps with SOL, 30 between USDC and USDT), plus, with
 *   SOL, the feed's own confidence. Anything a server would take beyond
 *   that has to show as a fee. No feed reading means no swap with SOL.
 *
 * Values are in 10^-17 dollars (base units scaled to 9 decimals times a
 * price in 10^-8 dollars), all in bigints.
 */

export type RateVerdict = 'within' | 'out_of_bound' | 'oracle_needed';

export interface RateReading {
  readonly verdict: RateVerdict;
  /** How far the minimum sits below the input's value at the oracle's rate, in bps (0 when above). */
  readonly gapBps: bigint | null;
}

/** A stablecoin's price in 10^-8 dollars: one dollar. */
const ONE_DOLLAR = 100_000_000n;

function valueOf(token: TokenSymbol, amount: bigint, solPrice: bigint): bigint {
  const price = token === 'SOL' ? solPrice : ONE_DOLLAR;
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
  /** Jupiter's stated routing fee, whole basis points rounded up (the approval's maxRoutingFeeBps). */
  readonly feeBps: number;
}

/** The feed's confidence in basis points of its price, rounded up. */
function confidenceBps(sol: SolUsdPrice): bigint {
  return (sol.conf * 10_000n + sol.price - 1n) / sol.price;
}

/** The most the minimum may sit below the input's value, in bps. */
export function toleranceBps(question: RateQuestion, sol: SolUsdPrice | null): bigint {
  const fee = BigInt(question.feeBps);
  return sol === null
    ? fee + STABLE_RATE_MARGIN_BPS
    : fee + SOL_RATE_MARGIN_BPS + confidenceBps(sol);
}

/** Whether the minimum is within the tolerance of the input's value at the oracle's rate. */
export function checkRate(question: RateQuestion, sol: SolUsdPrice | null): RateReading {
  const involvesSol = question.from === 'SOL' || question.to === 'SOL';
  if (involvesSol && sol === null) return { verdict: 'oracle_needed', gapBps: null };
  const price = sol?.price ?? ONE_DOLLAR;
  const given = valueOf(question.from, question.amount, price);
  const received = valueOf(question.to, question.minimum, price);
  const gapBps = given > received ? ((given - received) * 10_000n + given - 1n) / given : 0n;
  const tolerance = toleranceBps(question, involvesSol ? sol : null);
  const within = received * 10_000n >= given * (10_000n - tolerance);
  return { verdict: within ? 'within' : 'out_of_bound', gapBps };
}
