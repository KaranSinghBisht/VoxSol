import 'server-only';
import { createHash } from 'node:crypto';
import type { ServerLog } from '@/observability/server-log';
import { logAtMostEvery } from './config-report';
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
 * How long a request waits for the shared store. Upstash in the same region
 * as the function answers in a few milliseconds, so this only cuts off an
 * outage or a store far away, while adding at most half a second to a
 * request.
 */
export const STORE_TIMEOUT_MS = 500;

/** While the store keeps failing the same way, one server instance logs it again this often. */
export const STORE_FAILURE_LOG_EVERY_MS = 60 * 1000;

/**
 * The longest wait a refusal names. At 30 a minute the true wait is at most
 * 2 seconds; this only bounds what clocks that disagree could produce.
 */
const MAX_RETRY_AFTER_SECONDS = 60;

/**
 * Why the store gave no usable answer, for the log:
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
  /** This server instance's own budget, with the same limits, charged first on every request. */
  readonly memory: MemoryBudget;
  readonly log: ServerLog;
  /** Defaults to STORE_TIMEOUT_MS. */
  readonly timeoutMs?: number;
  /** The clock, in milliseconds. Tests move it. */
  readonly now?: () => number;
}

/**
 * A request budget kept in a store every server instance shares (Upstash,
 * see upstash-store.ts), so a user spread over instances still gets one
 * budget. Each request is checked twice:
 *
 * 1. This instance's in-memory budget is charged first. If it refuses, so
 *    does this, and the store isn't asked.
 * 2. Then the store. If it refuses, so does this, with the store's wait.
 * 3. If the store fails or doesn't answer in time, the request is allowed:
 *    the in-memory budget has already counted it, so an outage never lifts
 *    the limit, and never takes the portfolio down. The failure is logged
 *    by its category alone, at most once a minute per category.
 *
 * Charging memory on every request, not only during an outage, keeps it
 * current: otherwise the first failures after a busy stretch would find it
 * full and hand out an extra burst of 10 per instance.
 *
 * The price is that memory is sometimes slightly stricter than the store.
 * An instance's bucket sees only part of a user's traffic and has the same
 * limits, yet it can refuse a request the shared bucket would allow, for
 * two reasons: it refills continuously from the moment of each request,
 * while Upstash's bucket gets whole tokens at fixed 2-second steps that can
 * fall sooner; and it is charged for requests the store then refuses. While
 * the instances' clocks agree, both leave it less than one token behind,
 * and whatever the clocks say such a refusal asks for a wait of at most 2
 * seconds. (A simulation of both buckets over 20,000 random traffic
 * patterns found that gap, and never a larger one.)
 */
export function createSharedBudget(
  options: SharedBudgetOptions,
): (userId: string) => Promise<BudgetDecision> {
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? STORE_TIMEOUT_MS;
  return async (userId) => {
    const local = options.memory(userId);
    if (!local.ok) return local;
    const outcome = await askStore(options.store, budgetKey(userId), timeoutMs);
    if (outcome.ok) return decide(outcome.answer, now());
    logAtMostEvery(
      STORE_FAILURE_LOG_EVERY_MS,
      options.log,
      'portfolio.budget_store_unavailable',
      { failure: outcome.failure },
      now,
    );
    return { ok: true };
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
 * it the key.
 *
 * The request waits at most `timeoutMs`. A late answer is ignored, but the
 * work behind it can outlive the wait: upstash-store.ts gives each HTTP call
 * its own timeout of the same length, and the first call for a script can
 * take two (when Redis answers that it doesn't know the script yet, the
 * script is sent again in full). So abandoned work can run for about twice
 * the timeout.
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
