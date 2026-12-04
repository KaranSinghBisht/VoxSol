import 'server-only';
import { createHash } from 'node:crypto';
import type { ServerLog } from '@/observability/server-log';
import type { BudgetDecision, MemoryBudget } from './request-budget';

/** The shared store's answer for one request. */
export interface StoreAnswer {
  readonly allowed: boolean;
  /** When the user's next request will be allowed, in milliseconds since the epoch. */
  readonly resetAt: number;
}

/** Spends one request from the budget kept under `key`. Tests pass a stand-in. */
export type BudgetStore = (key: string) => Promise<StoreAnswer>;

/**
 * How long a request waits for the shared store before it uses this server
 * instance's own budget instead. Upstash in the same region as the function
 * answers in a few milliseconds, so this only cuts off an outage or a store
 * far away, while adding at most half a second to a request.
 */
export const STORE_TIMEOUT_MS = 500;

/**
 * The longest wait a refusal names. At 30 a minute the true wait is at most
 * 2 seconds; this only bounds what clocks that disagree could produce.
 */
const MAX_RETRY_AFTER_SECONDS = 60;

/**
 * Why a request used the in-memory budget, for the log:
 * - timeout: no answer within the timeout
 * - error: the store failed (the error itself is dropped, see askStore)
 * - invalid: an answer without a usable time
 */
type StoreFailure = 'timeout' | 'error' | 'invalid';

type StoreOutcome =
  | { readonly ok: true; readonly answer: StoreAnswer }
  | { readonly ok: false; readonly failure: StoreFailure };

export interface SharedBudgetOptions {
  readonly store: BudgetStore;
  /** This instance's own budget, for any request the store can't answer in time. */
  readonly fallback: MemoryBudget;
  readonly log: ServerLog;
  /** Defaults to STORE_TIMEOUT_MS. */
  readonly timeoutMs?: number;
  /** The clock, in milliseconds. Tests move it. */
  readonly now?: () => number;
}

/**
 * A request budget kept in a store every server instance shares (Upstash,
 * see upstash-store.ts), so a user spread over instances still gets one
 * budget. Each user's budget is kept under a hash of their Privy user ID.
 *
 * A store that fails or doesn't answer within the timeout never takes the
 * portfolio down and never lifts the limit: that request is counted against
 * this instance's in-memory budget instead, and the failure is logged by
 * its category alone.
 */
export function createSharedBudget(
  options: SharedBudgetOptions,
): (userId: string) => Promise<BudgetDecision> {
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? STORE_TIMEOUT_MS;
  return async (userId) => {
    const outcome = await askStore(options.store, budgetKey(userId), timeoutMs);
    if (!outcome.ok) {
      options.log('portfolio.budget_store_unavailable', { failure: outcome.failure });
      return options.fallback(userId);
    }
    return decide(outcome.answer, now());
  };
}

/**
 * The key a user's budget is kept under: the SHA-256 of their Privy user
 * ID, in hex. A hash, so the third-party store and its console never hold a
 * list of who uses the app. It is not a secret (anyone who knows an ID can
 * compute it), which is fine: it only has to keep users apart.
 */
export function budgetKey(userId: string): string {
  return createHash('sha256').update(userId).digest('hex');
}

function decide(answer: StoreAnswer, at: number): BudgetDecision {
  if (answer.allowed) return { ok: true };
  const seconds = Math.ceil((answer.resetAt - at) / 1000);
  return { ok: false, retryAfterSeconds: Math.min(MAX_RETRY_AFTER_SECONDS, Math.max(1, seconds)) };
}

/**
 * The store's answer, or why there is none. The store's error is dropped,
 * not logged: an Upstash error message quotes the command it sent, and with
 * it the key. A late answer is ignored; the call itself gives up on its own
 * (upstash-store.ts aborts it after the same timeout).
 */
async function askStore(store: BudgetStore, key: string, timeoutMs: number): Promise<StoreOutcome> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<StoreOutcome>((resolve) => {
    timer = setTimeout(() => {
      resolve({ ok: false, failure: 'timeout' });
    }, timeoutMs);
  });
  const answered = Promise.resolve()
    .then(() => store(key))
    .then(
      (answer): StoreOutcome =>
        Number.isFinite(answer.resetAt) ? { ok: true, answer } : { ok: false, failure: 'invalid' },
      (): StoreOutcome => ({ ok: false, failure: 'error' }),
    );
  try {
    return await Promise.race([answered, timedOut]);
  } finally {
    clearTimeout(timer);
  }
}
