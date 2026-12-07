/**
 * `@voxsol/solana/jupiter/timing`: how long a Jupiter order can still be
 * signed. The only Jupiter entry a browser may import: it holds pure
 * functions and types and imports nothing, so no key, transport or
 * server-only code can come with it. The browser check uses it to sign only
 * with time left (PLAN.md section 3).
 *
 * As the API states it (docs checked on 7 Dec 2026,
 * https://developers.jup.ag/docs/swap/order-and-execute.md):
 * - Aggregator routes (metis, dflow, okx): `lastValidBlockHeight` is the hard
 *   expiry. The transaction can't land once the chain passes that height.
 * - RFQ routes (jupiterz): `expireAt` is the market maker's expiry. A JupiterZ
 *   quote lives 55 seconds; Jupiter forwards the signed swap to the market
 *   maker only while 20 seconds remain, so the user has about 35
 *   (https://developers.jup.ag/docs/swap/routing/rfq/v1/quoting.md).
 */
export interface OrderExpiry {
  /** The last block height at which the transaction can land, when Jupiter gives one. */
  readonly lastValidBlockHeight: bigint | null;
  /** The RFQ quote's expiry in epoch milliseconds, or null on aggregator routes. */
  readonly expiresAtMs: number | null;
  /** When the server received the order, on its clock. */
  readonly receivedAtMs: number;
}

/** PLAN.md section 3: sign only with at least 15 seconds left on the quote. */
export const MIN_SIGNING_MARGIN_MS = 15_000;

/**
 * Milliseconds left before the RFQ quote expires (negative once it has), or
 * null when the order has no clock expiry and only the block height bounds it.
 */
export function msLeftOnQuote(expiry: OrderExpiry, nowMs: number): number | null {
  return expiry.expiresAtMs === null ? null : expiry.expiresAtMs - nowMs;
}

/**
 * Blocks left before the transaction can no longer land (negative once
 * past), given the chain's current block height, or null when the order
 * states no block height. Turning blocks into seconds needs the chain's
 * current slot time, so that is left to the caller that holds the RPC.
 */
export function blocksLeft(expiry: OrderExpiry, currentBlockHeight: bigint): bigint | null {
  return expiry.lastValidBlockHeight === null
    ? null
    : expiry.lastValidBlockHeight - currentBlockHeight;
}
