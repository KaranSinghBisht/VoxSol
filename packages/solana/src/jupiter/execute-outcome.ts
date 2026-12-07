import { z } from 'zod';
import { retryAtFromHeaders } from './rate-limit';
import { U64String, isSignature } from './primitives';
import type { RawResponse } from './transport';

/**
 * What POST /swap/v2/execute can answer, as documented on 7 Dec 2026 at
 * https://developers.jup.ag/docs/api-reference/swap/execute.md and
 * https://developers.jup.ag/docs/swap/order-and-execute.md#execute-error-codes
 *
 * Every answer becomes one of four outcomes. Only 'landed' and 'failed' are
 * final. 'unknown' means the transaction may still land until its blockhash
 * expires: the caller must find out on chain (README, "Execute outcomes")
 * and must not fetch a new order for the same swap until it knows.
 */
export type ExecuteOutcome =
  | {
      readonly kind: 'landed';
      readonly signature: string;
      readonly slot: bigint | null;
      /** What Jupiter parsed from the landed transaction; null if it sent none or they were malformed. */
      readonly amounts: ExecutedAmounts | null;
    }
  | {
      /** Final: this transaction never lands. A new order may be fetched. */
      readonly kind: 'failed';
      readonly reason: ExecuteFailure;
      readonly code: number | null;
    }
  | {
      /** Not final: look the transaction up on chain before anything else. */
      readonly kind: 'unknown';
      readonly reason: ExecuteUnknown;
      readonly code: number | null;
      readonly lookup: PendingLookup;
    }
  | {
      /** The API gateway refused before the request reached /execute: nothing was sent. */
      readonly kind: 'not_sent';
      readonly reason: 'rate_limited' | 'unauthorized';
      readonly retryAtMs: number | null;
    };

export const EXECUTE_FAILURES = [
  'order_not_found',
  'invalid_transaction',
  'not_fully_signed',
  'invalid_block_height',
  'expired',
  'rejected_by_market_maker',
] as const;
export type ExecuteFailure = (typeof EXECUTE_FAILURES)[number];

export const EXECUTE_UNKNOWNS = [
  'failed_to_land',
  'unknown_error',
  'unrecognised_code',
  'server_error',
  'timeout',
  'network',
  'unreadable',
  'inconsistent',
] as const;
export type ExecuteUnknown = (typeof EXECUTE_UNKNOWNS)[number];

/** Jupiter's amounts for a landed swap: what left and reached the wallet, and the route's own. */
export interface ExecutedAmounts {
  readonly totalInputAmount: bigint;
  readonly totalOutputAmount: bigint;
  readonly inputAmountResult: bigint;
  readonly outputAmountResult: bigint;
}

/** Everything needed to find a transaction whose fate is unknown. */
export interface PendingLookup {
  readonly requestId: string;
  readonly taker: string;
  /** The taker's own signature, base58: always known, since the taker signed before /execute. */
  readonly takerSignature: string;
  /**
   * The transaction's ID (its fee payer's signature), when known: the
   * taker's signature when the taker pays the fee, or the one /execute
   * returned. Null on gasless and RFQ orders when /execute returned none.
   */
  readonly transactionId: string | null;
  readonly lastValidBlockHeight: bigint | null;
  readonly expiresAtMs: number | null;
}

/** The documented codes, each final or not. Anything unlisted is 'unknown'. */
const CODE_OUTCOMES: ReadonlyMap<number, ExecuteFailure | ExecuteUnknown> = new Map<
  number,
  ExecuteFailure | ExecuteUnknown
>([
  [-1, 'order_not_found'],
  [-2, 'invalid_transaction'],
  [-3, 'invalid_transaction'],
  [-1000, 'failed_to_land'],
  [-1001, 'unknown_error'],
  [-1002, 'invalid_transaction'],
  [-1003, 'not_fully_signed'],
  [-1004, 'invalid_block_height'],
  [-1005, 'expired'],
  [-2000, 'failed_to_land'],
  [-2001, 'unknown_error'],
  [-2002, 'invalid_transaction'],
  [-2003, 'expired'],
  [-2004, 'rejected_by_market_maker'],
]);

const ExecuteBody = z.object({
  status: z.enum(['Success', 'Failed']).optional(),
  code: z.number().int().optional(),
  signature: z.string().optional(),
  slot: U64String.optional().catch(undefined),
});

const Amounts = z.object({
  totalInputAmount: U64String,
  totalOutputAmount: U64String,
  inputAmountResult: U64String,
  outputAmountResult: U64String,
});

/** The context an answer is read in: who signed, and what to look up if it's unknown. */
export type ExecuteContext = Omit<PendingLookup, 'transactionId'> & {
  /** Known before sending when the taker pays the fee. */
  readonly expectedTransactionId: string | null;
};

/**
 * Reads an /execute answer. Never throws: once a signed transaction has
 * been handed over, every answer is an outcome.
 */
export function classifyExecute(
  raw: RawResponse,
  context: ExecuteContext,
  nowMs: number,
): ExecuteOutcome {
  // 429, 401 and 403 come from the API gateway, before /execute sees the request.
  if (raw.status === 429) {
    const retryAtMs = retryAtFromHeaders(raw.headers, nowMs);
    return { kind: 'not_sent', reason: 'rate_limited', retryAtMs };
  }
  if (raw.status === 401 || raw.status === 403) {
    return { kind: 'not_sent', reason: 'unauthorized', retryAtMs: null };
  }
  return classifyAnswer(raw, context);
}

function classifyAnswer(raw: RawResponse, context: ExecuteContext): ExecuteOutcome {
  const parsed = raw.bodyProblem === null ? ExecuteBody.safeParse(raw.body) : null;
  const body = parsed?.success === true ? parsed.data : null;
  const code = body?.code ?? null;
  const signature = body?.signature;
  const returned = signature !== undefined && isSignature(signature) ? signature : null;
  const unknown = (reason: ExecuteUnknown): ExecuteOutcome =>
    unknownOutcome(reason, code, context, returned);
  if (raw.status >= 500) return unknown('server_error');
  if (body === null) return unknown('unreadable');
  if (raw.status === 200 && body.status === 'Success') {
    const landed = landedOutcome(raw.body, body.slot ?? null, code, returned, context);
    return landed ?? unknown('inconsistent');
  }
  if (raw.status !== 200 && raw.status !== 400) return unknown('unrecognised_code');
  return fromCode(code, unknown);
}

function fromCode(
  code: number | null,
  unknown: (reason: ExecuteUnknown) => ExecuteOutcome,
): ExecuteOutcome {
  const mapped = code === null ? undefined : CODE_OUTCOMES.get(code);
  if (mapped === undefined) return unknown('unrecognised_code');
  if (isFailure(mapped)) return { kind: 'failed', reason: mapped, code };
  return unknown(mapped);
}

function isFailure(value: ExecuteFailure | ExecuteUnknown): value is ExecuteFailure {
  return (EXECUTE_FAILURES as readonly string[]).includes(value);
}

/** A 'Success' that says code 0 and names the expected signature; anything else is inconsistent. */
function landedOutcome(
  body: unknown,
  slot: bigint | null,
  code: number | null,
  returned: string | null,
  context: ExecuteContext,
): ExecuteOutcome | null {
  if (code !== 0 || returned === null) return null;
  const expected = context.expectedTransactionId;
  if (expected !== null && expected !== returned) return null;
  const amounts = Amounts.safeParse(body);
  return {
    kind: 'landed',
    signature: returned,
    slot,
    amounts: amounts.success ? amounts.data : null,
  };
}

function unknownOutcome(
  reason: ExecuteUnknown,
  code: number | null,
  context: ExecuteContext,
  returned: string | null,
): ExecuteOutcome {
  const { expectedTransactionId, ...lookup } = context;
  // When the taker pays the fee its signature is the ID for certain; a returned one is a lead.
  return {
    kind: 'unknown',
    reason,
    code,
    lookup: { ...lookup, transactionId: expectedTransactionId ?? returned },
  };
}

/** The outcome when the request never got a complete answer. */
export function unansweredOutcome(
  reason: 'timeout' | 'network' | 'unreadable',
  context: ExecuteContext,
): ExecuteOutcome {
  return unknownOutcome(reason, null, context, null);
}
