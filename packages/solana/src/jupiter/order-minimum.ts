import type { RoutingFee } from './order-fees';
import type { Router } from './order-schema';
import { rateMicros } from './primitives';

const WHOLE_BPS = 10_000n;
const MICROS_PER_BPS = 1_000_000n;

/**
 * The least an order is sure to deliver, which is what the user is promised.
 *
 * Jupiter states its minimum as the quote less slippage, and on a Metis
 * route neither its docs nor landed transactions say whether the program
 * holds that floor before or after its fee comes out of the output. The
 * browser's check assumes before (packages/solana/README.md, "Jupiter's
 * on-chain floor and fee"), so the fee, in whole basis points as a route
 * carries it, comes off the stated minimum here. Promising the stated
 * figure had every Metis route with a fee refused (found 11 Dec 2026). A
 * JupiterZ fill moves exactly what it says or fails, so its minimum stands.
 */
export function sureMinimum(minimum: bigint, router: Router, fee: RoutingFee | null): bigint {
  if (router === 'jupiterz' || fee === null) return minimum;
  const bps = (rateMicros(fee.total.bps) + MICROS_PER_BPS - 1n) / MICROS_PER_BPS;
  return (minimum * (WHOLE_BPS - bps)) / WHOLE_BPS;
}
