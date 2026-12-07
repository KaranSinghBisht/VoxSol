import { z } from 'zod';
import { U64String, isSignature } from './primitives';
import { retryAtFromHeaders } from './rate-limit';
import type { RawResponse } from './transport';

/**
 * What POST /swap/v2/execute can answer, as documented on 7 Dec 2026 at
 * https://developers.jup.ag/docs/api-reference/swap/execute.md and
 * https://developers.jup.ag/docs/swap/order-and-execute.md#execute-error-codes
 *
 * An answer is final only when the docs make it certain: 'landed', 'failed'
 * (only code -1005, "expired before it landed") and 'not_sent' (the API
 * gateway refused before /execute saw the request). Everything else,
 * including "order not found", which can mean the order was already used,
 * is 'unknown': the caller looks the transaction up on chain (README,
 * "Execute outcomes") and fetches no new order until it knows.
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
      /** Final: this transaction can never land. A new order may be fetched. */
      readonly kind: 'failed';
      readonly reason: ExecuteFailure;
      readonly code: number;
    }
  | {
      /** Not final: look the transaction up on chain before anything else. */
      readonly kind: 'unknown';
      readonly reason: ExecuteUnknown;
      readonly code: number | null;
      readonly lookup: PendingLookup;
    }
  | {
      /** Final: the API gateway refused before the request reached /execute, so nothing was sent. */
      readonly kind: 'not_sent';
      readonly reason: 'rate_limited' | 'unauthorized';
      readonly retryAtMs: number | null;
    };

export const EXECUTE_FAILURES = ['expired'] as const;
export type ExecuteFailure = (typeof EXECUTE_FAILURES)[number];

export const EXECUTE_UNKNOWNS = [
  /** The order was already claimed, here or by another server instance: nothing was sent now. */
  'already_claimed',
  'order_not_found',
  'invalid_transaction',
  'not_fully_signed',
  'invalid_block_height',
  'quote_expired',
  'rejected_by_market_maker',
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
   * taker's signature when the taker pays the fee, else one /execute
   * returned. Null on gasless and RFQ orders when /execute returned none.
   */
  readonly transactionId: string | null;
  /** The message's blockhash: once the chain no longer accepts it, the transaction can never land. */
  readonly recentBlockhash: string;
  readonly lastValidBlockHeight: bigint | null;
  readonly expiresAtMs: number | null;
}

/**
 * Every documented code. Only -1005 says the transaction did not land and
 * cannot; for the rest the docs name the problem but not whether the
 * transaction was already forwarded, so they stay 'unknown'.
 */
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
  [-2003, 'quote_expired'],
  [-2004, 'rejected_by_market_maker'],
]);

const ExecuteBody = z.object({
  status: z.enum(['Success', 'Failed']).optional(),
  code: z.number().int().optional(),
  signature: z.string().nullish(),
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
  // 429, 401 and 403 come from the API gateway, before /execute sees the request
  // (https://developers.jup.ag/docs/portal/responses.md).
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
  const signature = body?.signature ?? null;
  const returned = signature !== null && isSignature(signature) ? signature : null;
  const unknown = (reason: ExecuteUnknown): ExecuteOutcome =>
    unknownOutcome(reason, code, context, returned);
  if (raw.status >= 500) return unknown('server_error');
  if (body === null) return unknown('unreadable');
  if (raw.status === 200 && body.status === 'Success') {
    const landed = landedOutcome(raw.body, body.slot ?? null, code, returned, context);
    return landed ?? unknown('inconsistent');
  }
  if (raw.status !== 200 && raw.status !== 400) return unknown('unrecognised_code');
  const mapped = code === null ? undefined : CODE_OUTCOMES.get(code);
  if (code === null || mapped === undefined) return unknown('unrecognised_code');
  if (mapped === 'expired') return { kind: 'failed', reason: mapped, code };
  return unknown(mapped);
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
  const transactionId = expectedTransactionId ?? returned;
  return { kind: 'unknown', reason, code, lookup: { ...lookup, transactionId } };
}

/** The outcome when the request never got a complete answer, or was never sent because the order was already claimed. */
export function unansweredOutcome(
  reason: 'timeout' | 'network' | 'unreadable' | 'already_claimed',
  context: ExecuteContext,
): ExecuteOutcome {
  return unknownOutcome(reason, null, context, null);
}

/**
 * An outcome in fixed words, safe to log: its kind, reason and documented
 * code, never a signature, address or amount. Such as "unknown
 * failed_to_land (-1000)" or "landed".
 */
export function describeOutcome(outcome: ExecuteOutcome): string {
  if (outcome.kind === 'landed') return 'landed';
  if (outcome.kind === 'not_sent') return `not_sent ${outcome.reason}`;
  const code =
    outcome.code !== null && CODE_OUTCOMES.has(outcome.code) ? ` (${String(outcome.code)})` : '';
  return `${outcome.kind} ${outcome.reason}${code}`;
}
