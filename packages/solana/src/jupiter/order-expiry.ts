import { JupiterError } from './errors';
import type { Router } from './order-schema';

/**
 * When a quote stops being usable, as the API states it (docs checked on
 * 7 Dec 2026, https://developers.jup.ag/docs/swap/order-and-execute.md):
 *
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
  /** When this server received the order, on the client's clock. */
  readonly receivedAtMs: number;
}

/** PLAN.md section 3: sign only with at least 15 seconds left on the quote. */
export const MIN_SIGNING_MARGIN_MS = 15_000;

/** A seconds timestamp in this century is below 1e11; a milliseconds one is above. */
const SECONDS_BELOW = 1e11;
/** An expiry this far from receipt means the unit or format was misread. */
const MAX_SKEW_MS = 10 * 60_000;
const DIGITS = /^\d{1,13}$/;
const ISO_8601 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * `expireAt` in epoch milliseconds, or null if unreadable. The docs call it
 * a "timestamp" string without a format, so Unix seconds, Unix milliseconds
 * and ISO 8601 are all accepted until a live response settles which it is.
 */
export function parseExpireAt(value: string): number | null {
  if (DIGITS.test(value)) {
    const number = Number(value);
    return number < SECONDS_BELOW ? number * 1000 : number;
  }
  if (!ISO_8601.test(value)) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

interface ExpiryFields {
  readonly router: Router;
  readonly lastValidBlockHeight?: bigint | undefined;
  readonly expireAt?: string | undefined;
}

/**
 * The expiry the order states. An RFQ order needs a readable `expireAt`
 * within ten minutes of receipt; an aggregator order needs
 * `lastValidBlockHeight`. Otherwise JupiterError('expiry_unreadable').
 */
export function orderExpiry(fields: ExpiryFields, receivedAtMs: number): OrderExpiry {
  const lastValidBlockHeight = fields.lastValidBlockHeight ?? null;
  if (fields.router !== 'jupiterz') {
    if (lastValidBlockHeight === null) {
      throw new JupiterError('expiry_unreadable', { detail: 'no last valid block height' });
    }
    return { lastValidBlockHeight, expiresAtMs: null, receivedAtMs };
  }
  const expiresAtMs = fields.expireAt === undefined ? null : parseExpireAt(fields.expireAt);
  if (expiresAtMs === null || Math.abs(expiresAtMs - receivedAtMs) > MAX_SKEW_MS) {
    throw new JupiterError('expiry_unreadable', { detail: 'no readable quote expiry' });
  }
  return { lastValidBlockHeight, expiresAtMs, receivedAtMs };
}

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
