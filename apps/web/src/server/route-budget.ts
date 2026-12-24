import 'server-only';
import { createRequestBudget, type RequestBudget } from '@/security/request-budget';

/**
 * Reads: 40 back to back, then 60 a minute. Opening the app asks for eight
 * things, and coming back Home for four; this leaves room for looking
 * through every section, reloads and retries, and stops a loop.
 */
export const READ_LIMITS = { burst: 40, perMinute: 60 } as const;

/**
 * Writes: 20 back to back, then 30 a minute. One payment is two or three
 * (the plan, maybe a fresh copy, the signed transaction), a spoken one a
 * few more, and pausing, declining or disconnecting an app one each. So
 * nobody in a hurry meets it, and it still bounds the signature checks and
 * database writes one token can cause. What costs money has tighter limits
 * of its own (voice, the language model).
 */
export const WRITE_LIMITS = { burst: 20, perMinute: 30 } as const;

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
