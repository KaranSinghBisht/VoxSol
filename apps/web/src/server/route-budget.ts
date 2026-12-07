import 'server-only';
import { createRequestBudget, type RequestBudget } from '@/security/request-budget';

/**
 * Reads: 20 back to back, then 60 a minute. Opening the app asks /api/me
 * twice and the address book once; this leaves room for reloads and
 * retries, and stops a loop.
 */
export const READ_LIMITS = { burst: 20, perMinute: 60 } as const;

/**
 * Writes: 5 back to back, then 10 a minute. Every write the kit serves
 * today carries a signature the user made with a passkey tap, which no
 * person does more often; this also bounds the signature checks and
 * database writes one token can cause.
 */
export const WRITE_LIMITS = { burst: 5, perMinute: 10 } as const;

/** One budget for reads and a stricter one for writes, each per user (the Privy user ID). */
export interface RouteBudgets {
  readonly read: RequestBudget;
  readonly write: RequestBudget;
}

/**
 * This server instance's budgets, in memory (security/request-budget.ts
 * says what that allows: each instance keeps its own, and a cold start
 * empties them). Every user route shares them, so a user's reads on one
 * route count against reads on all.
 */
export const INSTANCE_BUDGETS: RouteBudgets = {
  read: createRequestBudget(READ_LIMITS),
  write: createRequestBudget(WRITE_LIMITS),
};
