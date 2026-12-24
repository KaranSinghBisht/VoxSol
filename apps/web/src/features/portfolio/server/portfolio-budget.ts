import 'server-only';
import type { EnvSource } from '@/features/auth/public-env';
import { logServerError, type ServerLog } from '@/observability/server-log';
import { reportConfigProblem } from './config-report';
import { readUpstashConfig, type UpstashConfig } from './env';
import { createRequestBudget, type MemoryBudget, type RequestBudget } from './request-budget';
import { createSharedBudget, STORE_TIMEOUT_MS, type BudgetStore } from './shared-budget';
import { connectUpstash, createUpstashStore } from './upstash-store';

/**
 * Each signed-in user may make 40 requests back to back, then 30 a minute:
 * more than anyone needs who taps through the sections as fast as they can.
 * Each of them asks for the balances, and so does the AI allowance's card in
 * most. None of it reaches Helius or Jupiter while the last answer is fresh
 * (sources.ts).
 */
export const PORTFOLIO_LIMITS = { burst: 40, perMinute: 30 } as const;

export interface BudgetSelectorDeps {
  /** This server instance's own budget. */
  readonly memory: MemoryBudget;
  /** Builds the store for a configured Upstash database. Tests pass a stand-in. */
  readonly connect: (config: UpstashConfig) => BudgetStore;
  readonly log: ServerLog;
}

/** The request budget to use, given the environment. */
export type BudgetSelector = (env: EnvSource) => RequestBudget;

interface SharedBudget {
  readonly url: string;
  readonly token: string;
  readonly budget: RequestBudget;
}

/**
 * Picks the budget for each request:
 * - neither Upstash variable set (local development, CI, production until
 *   the database exists): the in-memory budget, quietly;
 * - both set and well formed: the shared budget, built once and reused;
 * - anything else: the in-memory budget, with the variables' states (never
 *   their values) logged at most every 10 minutes.
 */
export function createBudgetSelector(deps: BudgetSelectorDeps): BudgetSelector {
  let shared: SharedBudget | null = null;
  return (env) => {
    const config = readUpstashConfig(env);
    if (config.state === 'absent') return deps.memory;
    if (config.state === 'invalid') {
      const states = { url: config.url, token: config.token };
      reportConfigProblem(deps.log, 'portfolio.budget_store_unconfigured', states);
      return deps.memory;
    }
    if (shared === null || shared.url !== config.url || shared.token !== config.token) {
      const store = deps.connect({ url: config.url, token: config.token });
      const budget = createSharedBudget({ store, memory: deps.memory, log: deps.log });
      shared = { url: config.url, token: config.token, budget };
    }
    return shared.budget;
  };
}

/** This server instance's budgets: shared through Upstash once it is configured, else in memory. */
export const portfolioBudget: BudgetSelector = createBudgetSelector({
  memory: createRequestBudget(PORTFOLIO_LIMITS),
  connect: (config) =>
    createUpstashStore(connectUpstash(config, STORE_TIMEOUT_MS), PORTFOLIO_LIMITS),
  log: logServerError,
});
