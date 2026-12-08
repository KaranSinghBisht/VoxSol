import 'server-only';
import { ChainFault } from '@/features/send/server/result';
import { describeError } from '@/observability/error-detail';
import type { ServerLog } from '@/observability/server-log';
import type { SwapError, SwapErrorBody } from '../contract';

export { ChainFault, fromChain } from '@/features/send/server/result';

/** A step's answer: the body with its status, or a fixed error code (and its figure). */
export type SwapResult<T> =
  | { readonly ok: true; readonly status: 200 | 201; readonly value: T }
  | { readonly ok: false; readonly body: SwapErrorBody };

/** A value, or the refusal a step answers with instead. */
export type Issue<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly body: SwapErrorBody };

export function answer<T>(value: T, status: 200 | 201 = 200): SwapResult<T> {
  return { ok: true, status, value };
}

export function refuse(
  error: SwapError,
  extra: Omit<SwapErrorBody, 'error'> = {},
): SwapResult<never> {
  return { ok: false, body: { error, ...extra } };
}

/**
 * Runs `work`, turning a throw into a fixed answer: `chain_unavailable`
 * (502) for the RPC, `unavailable` (503) for the store and anything else.
 * Only the error's class name is logged.
 */
export async function guarded<T>(
  log: ServerLog,
  step: string,
  work: () => Promise<SwapResult<T>>,
): Promise<SwapResult<T>> {
  try {
    return await work();
  } catch (error) {
    const chain = error instanceof ChainFault;
    log(chain ? 'swap.chain_unavailable' : 'swap.unavailable', {
      step,
      error: describeError(chain ? error.cause : error),
    });
    return refuse(chain ? 'chain_unavailable' : 'unavailable');
  }
}
