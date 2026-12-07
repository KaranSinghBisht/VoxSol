import 'server-only';
import { describeError } from '@/observability/error-detail';
import type { ServerLog } from '@/observability/server-log';
import type { SendError, SendErrorBody } from '../contract';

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
