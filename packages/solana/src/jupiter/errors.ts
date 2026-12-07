import type { z } from 'zod';

/**
 * Every way a Jupiter call can fail, as a fixed word. Callers branch on the
 * code; logs print it. Nothing Jupiter sent (body text, a field name, an
 * error message) ever becomes part of an error.
 */
export const JUPITER_ERROR_CODES = [
  /** Our own arguments are wrong: a bug in the caller, never the user's input. */
  'invalid_request',
  /** A mint outside the beta list (`TOKENS`), in a request or in a response. */
  'mint_not_allowed',
  /** Jupiter answered 429, or the shared limiter would make the caller wait too long. */
  'rate_limited',
  /** No complete answer within the timeout. */
  'timeout',
  /** The request never got an HTTP answer. */
  'network',
  /** HTTP 401 or 403: the key is wrong, lacks access, or a firewall rule refused it. */
  'unauthorized',
  /** Any other HTTP status outside 200 to 299. */
  'status',
  /** The body could not be read as JSON. */
  'body',
  /** The JSON was not the documented shape. */
  'shape',
  /** The answer is not for what we asked: another pair, amount, taker or mode. */
  'response_mismatch',
  /** The guaranteed minimum is further below the quote than `MAX_SLIPPAGE_BPS` allows. */
  'slippage_too_high',
  /** The response says a referral or integrator fee is being taken. */
  'integrator_fee',
  /** A fee above Jupiter's own platform fee that gasless support does not explain. */
  'unexplained_fee',
  /** A fee is charged, but its mint or amount can't be stated exactly. */
  'fee_unreadable',
  /** A total fee rate above `MAX_TOTAL_FEE_BPS`. */
  'fee_too_high',
  /** /order answered with a quote but no transaction. */
  'no_transaction',
  /** /order priced the swap but could not build it; `reason` says why. */
  'not_buildable',
  /** The transaction could not be decoded, or is not a v0 transaction. */
  'transaction_unreadable',
  /** The transaction's signers or fee payer are not the ones the response describes. */
  'unexpected_signer',
  /** The quote's expiry is missing or unreadable. */
  'expiry_unreadable',
  /** /build added a tip instruction nobody asked for. */
  'tip_present',
  /** The shared execute claim threw or gave no answer: nothing was sent. */
  'claim_failed',
  /** The signed transaction is not the transaction the order returned. */
  'transaction_mismatch',
  /** The taker has not signed the transaction. */
  'not_signed',
] as const;

export type JupiterErrorCode = (typeof JUPITER_ERROR_CODES)[number];

/**
 * Why /order could not build a transaction it priced: Jupiter's `errorCode`,
 * read together with the router that won, as the docs require.
 */
export const NOT_BUILDABLE_REASONS = [
  'insufficient_funds',
  'insufficient_sol',
  'below_gasless_minimum',
  'missing_token_account',
  'quote_unbuildable',
  'unknown',
] as const;

export type NotBuildableReason = (typeof NOT_BUILDABLE_REASONS)[number];

export interface JupiterErrorOptions {
  /** Fixed words, names and numbers of our own. Never text from the response. */
  readonly detail?: string;
  /** When a rate-limited caller may try again, in epoch milliseconds. */
  readonly retryAtMs?: number;
  readonly reason?: NotBuildableReason;
}

/**
 * A Jupiter call failed. The message is made only from the code and a detail
 * the caller built from its own words, so it is safe to log as it is.
 */
export class JupiterError extends Error {
  override readonly name = 'JupiterError';
  readonly code: JupiterErrorCode;
  readonly retryAtMs: number | null;
  readonly reason: NotBuildableReason | null;

  constructor(code: JupiterErrorCode, options: JupiterErrorOptions = {}) {
    const detail = options.detail === undefined ? '' : `: ${options.detail}`;
    super(`jupiter ${code}${detail}`);
    this.code = code;
    this.retryAtMs = options.retryAtMs ?? null;
    this.reason = options.reason ?? null;
  }
}

/** An error class name, such as TypeError: letters and digits only. */
const ERROR_NAME = /^[A-Za-z][A-Za-z0-9]{0,63}$/;

/**
 * A thrown value as its class name only. The message is always left out:
 * a transport's error can quote the URL, a header or the body.
 */
export function describeThrown(error: unknown): string {
  if (!(error instanceof Error)) return 'non-error thrown';
  return ERROR_NAME.test(error.name) ? error.name : 'Error';
}

/**
 * The data if it matches the schema; otherwise a 'shape' error naming the
 * first problem by zod's issue code and where it was, such as
 * "*.0.* (depth 3): invalid_type". Property names are written as `*`, so no
 * field name reaches a log; array indexes are positions and are kept.
 */
export function parseShape<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const where = issue === undefined ? '(root)' : describePath(issue.path);
  throw new JupiterError('shape', { detail: `${where}: ${issue?.code ?? 'invalid'}` });
}

function describePath(path: readonly PropertyKey[]): string {
  if (path.length === 0) return '(root)';
  const masked = path.map((segment) => (typeof segment === 'number' ? String(segment) : '*'));
  return `${masked.join('.')} (depth ${String(path.length)})`;
}
