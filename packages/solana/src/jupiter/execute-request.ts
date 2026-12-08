import type { Clock } from './clock';
import { JupiterError, describeThrown } from './errors';
import type { ExecuteContext } from './execute-outcome';
import type { OrderFacts } from './order-facts';
import { decodeTransaction, sameMessage } from './signers';

/**
 * Records, in storage every server instance shares, that this order's
 * request ID is being handed to /execute, atomically: exactly one caller
 * ever gets 'claimed' for a request ID; every later one gets
 * 'already_claimed'. In the app this is the swap proposal's status moving
 * from "approved" to "executing" in one conditional update. It must throw
 * if it can't tell; the client then sends nothing.
 */
export type ClaimExecution = (requestId: string) => Promise<'claimed' | 'already_claimed'>;

/**
 * What /execute needs of an order: its request ID, its taker and expiry,
 * and its transaction. An `Order` from `order()` is one; a server that
 * stored these when it issued the order (and found the signed transaction
 * among the ones it issued) can rebuild one in a later request.
 */
export interface ExecutableOrder {
  readonly facts: Pick<OrderFacts, 'requestId' | 'taker' | 'expiry'>;
  /** The order's transaction, base64: the signed one must carry exactly its message. */
  readonly transaction: string;
}

/** What the caller hands back after the user approved and signed. */
export interface ExecuteRequest {
  /** The order as `order()` returned it, or rebuilt from what was stored (ExecutableOrder). */
  readonly order: ExecutableOrder;
  /** The order's transaction, base64, with the taker's signature added and nothing else changed. */
  readonly signedTransaction: string;
  /** The durable, shared claim. Required: an in-memory guard alone can't stop a second instance. */
  readonly claim: ClaimExecution;
}

export interface PreparedExecution {
  /** The JSON body for POST /execute: the signed transaction and the order's request ID. */
  readonly body: string;
  readonly context: ExecuteContext;
}

/**
 * Checks a signed transaction before it goes to /execute: it must carry
 * exactly the order's message (Jupiter lands only the unmodified /order
 * transaction, and the user approved that one), and the taker's own slot,
 * found by its account key in the message, must be signed. Throws
 * 'transaction_mismatch', 'not_signed' or 'transaction_unreadable'.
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
      recentBlockhash: signed.recentBlockhash,
      lastValidBlockHeight: facts.expiry.lastValidBlockHeight,
      expiresAtMs: facts.expiry.expiresAtMs,
    },
  };
}

/** Request IDs remembered per client: far more than one instance sees in a quote's lifetime. */
const MAX_REMEMBERED = 10_000;

export interface SubmittedOrders {
  claim(requestId: string): boolean;
  release(requestId: string): void;
}

/**
 * The request IDs this client has claimed: the second line of defence, in
 * one process's memory. The shared `ClaimExecution` is the first.
 */
export function createSubmittedOrders(): SubmittedOrders {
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

/** The shared claim must answer within 5 seconds, or nothing is sent. */
export const CLAIM_TIMEOUT_MS = 5000;

const TIMED_OUT = Symbol('timed out');

/**
 * Claims the order in memory, then in shared storage. 'already_claimed'
 * from either means nothing may be sent. A shared claim that throws,
 * answers anything else, or doesn't answer within `CLAIM_TIMEOUT_MS` on
 * `clock` throws 'claim_failed', and nothing is sent.
 */
export async function claimOnce(
  requestId: string,
  shared: ClaimExecution,
  local: SubmittedOrders,
  clock: Clock,
): Promise<'claimed' | 'already_claimed'> {
  if (!local.claim(requestId)) return 'already_claimed';
  const timer = new AbortController();
  let answer: unknown;
  try {
    const pending = Promise.resolve().then(() => shared(requestId));
    // A claim that answers or fails after the deadline is ignored.
    pending.catch(() => undefined);
    const deadline = clock.sleep(CLAIM_TIMEOUT_MS, timer.signal).then(() => TIMED_OUT);
    answer = await Promise.race([pending, deadline]);
  } catch (error) {
    local.release(requestId);
    throw new JupiterError('claim_failed', { detail: describeThrown(error) });
  } finally {
    timer.abort();
  }
  if (answer === 'claimed' || answer === 'already_claimed') return answer;
  local.release(requestId);
  const detail = answer === TIMED_OUT ? 'no answer in time' : 'unexpected answer';
  throw new JupiterError('claim_failed', { detail });
}
