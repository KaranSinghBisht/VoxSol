import { JupiterError } from './errors';
import type { ExecuteContext } from './execute-outcome';
import type { Order } from './order-facts';
import { decodeTransaction, sameMessage } from './signers';

/** What the caller hands back after the user approved and signed. */
export interface ExecuteRequest {
  /** The order exactly as `order()` returned it. */
  readonly order: Order;
  /** The order's transaction, base64, with the taker's signature added and nothing else changed. */
  readonly signedTransaction: string;
}

export interface PreparedExecution {
  /** The JSON body for POST /execute: the signed transaction and the order's request ID. */
  readonly body: string;
  readonly context: ExecuteContext;
}

/**
 * Checks a signed transaction before it goes to /execute: it must carry
 * exactly the order's message (Jupiter lands only the unmodified /order
 * transaction, and the user approved that one), and the taker must have
 * signed it. Throws 'transaction_mismatch', 'not_signed' or
 * 'transaction_unreadable'.
 */
export function prepareExecution(request: ExecuteRequest): PreparedExecution {
  const { facts } = request.order;
  const original = decodeTransaction(request.order.transaction);
  const signed = decodeTransaction(request.signedTransaction);
  if (!sameMessage(original, signed)) {
    throw new JupiterError('transaction_mismatch', { detail: 'another message' });
  }
  const takerSignature = signed.signers.find((slot) => slot.address === facts.taker)?.signature;
  if (takerSignature === undefined || takerSignature === null) {
    throw new JupiterError('not_signed', { detail: 'no taker signature' });
  }
  // A transaction's ID is its fee payer's signature: known now only if the taker pays.
  const feePayer = signed.signers[0]?.address;
  return {
    body: JSON.stringify({
      signedTransaction: request.signedTransaction,
      requestId: facts.requestId,
    }),
    context: {
      requestId: facts.requestId,
      taker: facts.taker,
      takerSignature,
      expectedTransactionId: feePayer === facts.taker ? takerSignature : null,
      lastValidBlockHeight: facts.expiry.lastValidBlockHeight,
      expiresAtMs: facts.expiry.expiresAtMs,
    },
  };
}

/** Request IDs remembered per client: far more than one instance sees in a quote's lifetime. */
const MAX_REMEMBERED = 10_000;

/**
 * The request IDs this client has handed to /execute. A second call for the
 * same order is refused before anything is sent.
 */
export function createSubmittedOrders(): {
  claim(requestId: string): boolean;
  release(requestId: string): void;
} {
  const ids = new Set<string>();
  return {
    claim(requestId) {
      if (ids.has(requestId)) return false;
      ids.add(requestId);
      // Sets keep insertion order, so the first entry is the oldest.
      if (ids.size > MAX_REMEMBERED) {
        const oldest = ids.values().next();
        if (oldest.done !== true) ids.delete(oldest.value);
      }
      return true;
    },
    release(requestId) {
      ids.delete(requestId);
    },
  };
}
