import 'server-only';
import { NO_STORE, RETRY_AFTER_SECONDS } from '@/features/auth/server/request-auth';
import { describeError } from '@/observability/error-detail';
import type { ServerLog } from '@/observability/server-log';
import { SEND_ERRORS, type SendError, type SendErrorBody } from '../contract';

/** A step's answer: the body to send with its status, or a fixed error code. */
export type SendResult<T> =
  | { readonly ok: true; readonly status: 200 | 201; readonly value: T }
  | { readonly ok: false; readonly body: SendErrorBody };

export function answer<T>(value: T, status: 200 | 201 = 200): SendResult<T> {
  return { ok: true, status, value };
}

export function refuse(
  error: SendError,
  extra: Omit<SendErrorBody, 'error'> = {},
): SendResult<never> {
  return { ok: false, body: { error, ...extra } };
}

/** A chain call that threw, wrapped so `guarded` answers 502, not 503. */
export class ChainFault extends Error {
  constructor(cause: unknown) {
    super('The server-side Solana RPC failed.', { cause });
    this.name = 'ChainFault';
  }
}

/**
 * Runs `work`, and turns a throw from a store or a chain into a fixed
 * answer: `unavailable` (503) for the store and anything unexpected,
 * `chain_unavailable` (502) for the RPC. Only the error's class name is
 * logged, never its message, which could quote an address or a URL.
 */
export async function guarded<T>(
  log: ServerLog,
  step: string,
  work: () => Promise<SendResult<T>>,
): Promise<SendResult<T>> {
  try {
    return await work();
  } catch (error) {
    const chain = error instanceof ChainFault;
    log(chain ? 'send.chain_unavailable' : 'send.unavailable', {
      step,
      error: describeError(chain ? error.cause : error),
    });
    return refuse(chain ? 'chain_unavailable' : 'unavailable');
  }
}

/** `call()`, with any throw marked as the chain's. */
export async function fromChain<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    throw new ChainFault(error);
  }
}

/** JSON.stringify with bigints as decimal strings: the contract's amounts are strings. */
function jsonBody(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    typeof item === 'bigint' ? item.toString() : item,
  );
}

/**
 * The HTTP response for a step's result: never cached; 502 and 503 say when
 * to come back. For the route lane, so every send route answers alike.
 */
export function toResponse<T>(result: SendResult<T>): Response {
  const status = result.ok ? result.status : SEND_ERRORS[result.body.error];
  const headers: Record<string, string> = { ...NO_STORE, 'Content-Type': 'application/json' };
  if (status === 502 || status === 503) headers['Retry-After'] = String(RETRY_AFTER_SECONDS);
  return new Response(jsonBody(result.ok ? result.value : result.body), { status, headers });
}
