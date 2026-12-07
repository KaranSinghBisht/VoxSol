import 'server-only';

export interface RequestBudgetOptions {
  /** Requests a user may make back to back: the bucket's size. */
  readonly burst: number;
  /** Requests a minute a user may keep up: the bucket's refill rate. */
  readonly perMinute: number;
  /** The clock, in milliseconds. Tests move it. */
  readonly now?: () => number;
  /** Users tracked at once; past it, those who asked least recently are forgotten. */
  readonly maxUsers?: number;
}

export type BudgetDecision =
  { readonly ok: true } | { readonly ok: false; readonly retryAfterSeconds: number };

/**
 * Spends one request from a user's budget, or says how long until one is
 * free. The in-memory budget answers at once; the shared one
 * (features/portfolio/server/shared-budget.ts) asks Upstash first.
 */
export type RequestBudget = (userId: string) => BudgetDecision | Promise<BudgetDecision>;

/** The in-memory budget, which answers at once. */
export type MemoryBudget = (userId: string) => BudgetDecision;

interface Bucket {
  readonly tokens: number;
  readonly at: number;
}

const DEFAULT_MAX_USERS = 10_000;

/**
 * A request budget per user: a token bucket keyed by the Privy user ID (the
 * portfolio) or a keyed hash of the client address (the monitoring routes). A
 * bucket starts full at `burst` tokens, each request takes one, and tokens
 * come back at `perMinute`. A request that finds no whole token is refused
 * with the seconds until one is back.
 *
 * IN MEMORY, SO PER SERVER INSTANCE. Every serverless instance keeps its own
 * buckets and a cold start empties them, so a user spread over several
 * instances gets several budgets. So this budget is used alone only while
 * Upstash isn't configured (local development, CI). Once it is, this one is
 * still charged first on every request, and the shared budget
 * (features/portfolio/server/shared-budget.ts) is asked after it, so one
 * holds across instances and this one still holds when Upstash can't answer.
 * The monitoring routes use this one alone for now.
 *
 * Forgetting a user (past `maxUsers`) hands them a full bucket again. The
 * forgotten are those who asked least recently, whose buckets have almost
 * always refilled by then, so this bounds memory without loosening the limit.
 */
export function createRequestBudget(options: RequestBudgetOptions): MemoryBudget {
  // Date.now is looked up on each call, not kept, so a test can fake the clock.
  const now = options.now ?? (() => Date.now());
  const perMs = options.perMinute / 60_000;
  const maxUsers = options.maxUsers ?? DEFAULT_MAX_USERS;
  const buckets = new Map<string, Bucket>();

  return (userId) => {
    const at = now();
    const bucket = buckets.get(userId);
    const refilled =
      bucket === undefined
        ? options.burst
        : // A clock that steps backwards refills nothing, never a negative amount.
          bucket.tokens + Math.max(0, at - bucket.at) * perMs;
    const tokens = Math.min(options.burst, refilled);
    if (tokens < 1) {
      return { ok: false, retryAfterSeconds: Math.ceil((1 - tokens) / perMs / 1000) };
    }
    // Deleting first moves the user to the end: the map stays in order of last use.
    buckets.delete(userId);
    buckets.set(userId, { tokens: tokens - 1, at });
    forgetOldest(buckets, maxUsers);
    return { ok: true };
  };
}

function forgetOldest(buckets: Map<string, Bucket>, maxUsers: number): void {
  for (const userId of buckets.keys()) {
    if (buckets.size <= maxUsers) return;
    buckets.delete(userId);
  }
}
