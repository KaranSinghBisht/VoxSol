import 'server-only';
import type { ActivityChain } from './chain-reads';

/**
 * Every provider call Activity makes, on this server instance, one at a
 * time every 200 ms: 5 a second, half of the free plan's 10 a second for
 * the whole app, so sends (which never pass through here) keep the rest. A
 * first page makes up to 17 calls, which then start within 3.2 seconds of
 * its 5 (activity-route.ts). A call that would wait past MAX_WAIT_MS is
 * refused at once rather than queued, so a burst of pages can't build a
 * backlog; a call whose page gives up while it waits is dropped.
 */
export const ACTIVITY_CALLS_PER_SECOND = 5;
export const MAX_WAIT_MS = 5_000;

/** The limiter has no slot soon enough: the call is treated like a failed read. */
export class LimiterBusy extends Error {
  override readonly name = 'LimiterBusy';
}

export interface CallLimiter {
  /** Runs `work` in its turn; rejects with LimiterBusy, or once `signal` aborts while waiting. */
  run<T>(work: () => Promise<T>, signal: AbortSignal): Promise<T>;
}

export interface LimiterOptions {
  readonly perSecond: number;
  readonly maxWaitMs: number;
  /** The clock, in milliseconds. */
  readonly now?: () => number;
  /** Waits `ms`, or rejects once `signal` aborts. Tests pass one that doesn't use timers. */
  readonly wait?: (ms: number, signal: AbortSignal) => Promise<void>;
}

function timerWait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    }, ms);
    const stop = () => {
      clearTimeout(timer);
      reject(new Error('aborted while waiting'));
    };
    signal.addEventListener('abort', stop, { once: true });
  });
}

/** Spaces calls evenly: each takes the next free moment, at least 1/perSecond after the last. */
export function createCallLimiter(options: LimiterOptions): CallLimiter {
  const now = options.now ?? Date.now;
  const wait = options.wait ?? timerWait;
  const spacing = 1000 / options.perSecond;
  let nextFree = Number.NEGATIVE_INFINITY;
  return {
    async run(work, signal) {
      if (signal.aborted) throw new Error('aborted before its turn');
      const at = now();
      const slot = Math.max(at, nextFree);
      if (slot - at > options.maxWaitMs) throw new LimiterBusy();
      nextFree = slot + spacing;
      if (slot > at) await wait(slot - at, signal);
      return work();
    },
  };
}

/** This instance's limiter, shared by every Activity page it serves. */
export const INSTANCE_LIMITER: CallLimiter = createCallLimiter({
  perSecond: ACTIVITY_CALLS_PER_SECOND,
  maxWaitMs: MAX_WAIT_MS,
});

/** `chain` with every call taking its turn at `limiter`, given up when `signal` aborts. */
export function limitedChain(
  chain: ActivityChain,
  limiter: CallLimiter,
  signal: AbortSignal,
): ActivityChain {
  return {
    accounts: (addresses) => limiter.run(() => chain.accounts(addresses), signal),
    signatures: (account, page) => limiter.run(() => chain.signatures(account, page), signal),
    transaction: (signature) => limiter.run(() => chain.transaction(signature), signal),
  };
}
