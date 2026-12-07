import { JupiterError } from './errors';
import type { Router } from './order-schema';
import type { OrderExpiry } from './timing';

/**
 * Reads an order's expiry; the types and the pure timing helpers the
 * browser also needs live in `timing.ts`.
 */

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
