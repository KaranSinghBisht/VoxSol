import 'server-only';
import type { Address } from '@solana/kit';
import type { EnvSource } from '@/features/auth/public-env';
import { createRequestBudget, type RequestBudget } from '@/security/request-budget';
import type { ServerLog } from '@/observability/server-log';
import { answerOk, refuse } from '@/server/route-answers';
import { readRoute, type UserRoute } from '@/server/user-route';
import { ACTIVITY_ERRORS, ActivityQuery } from '../contract';
import { createChainCaches, type ActivityChain, type ChainCaches } from './chain-reads';
import { decodeCursor, FIRST_PAGE } from './cursor';
import { dbActivityStore, liveActivityChain } from './live-deps';
import { loadActivity } from './load-activity';

/** How long a page waits for the chain before it shows the ledger alone. */
export const CHAIN_DEADLINE_MS = 5_000;

/**
 * Pages that read the chain, per user, on top of the kit's read budget
 * (every page costs one read there too): 10 back to back, then 20 a
 * minute. Each page can cost up to 13 of the RPC plan's credits, and the
 * caches don't help a user who pages on and on.
 */
export const ACTIVITY_LIMITS = { burst: 10, perMinute: 20 } as const;

export interface ActivityRouteDeps {
  /** The server's RPC for one page; Helius over HELIUS_API_KEY by default. */
  readonly chainFor?: (env: EnvSource, signal: AbortSignal, log: ServerLog) => ActivityChain;
  /** When the chain's reads give up; CHAIN_DEADLINE_MS from now by default. */
  readonly chainDeadline?: () => AbortSignal;
  readonly caches?: ChainCaches;
  readonly budget?: RequestBudget;
}

/**
 * GET /api/activity[?cursor=...]: the signed-in user's sends, swaps and
 * receives, newest first (README.md). The wallet is the one first use
 * bound to the account, never a parameter: the query takes only a cursor,
 * so no request can ask about another wallet.
 */
export function activityRoute(deps: ActivityRouteDeps = {}): UserRoute {
  const caches = deps.caches ?? createChainCaches();
  const budget = deps.budget ?? createRequestBudget(ACTIVITY_LIMITS);
  const chainFor = deps.chainFor ?? liveActivityChain;
  const deadline = deps.chainDeadline ?? (() => AbortSignal.timeout(CHAIN_DEADLINE_MS));
  return readRoute({
    name: 'activity.list',
    routePath: '/api/activity/route',
    errors: ACTIVITY_ERRORS,
    onboarding: 'required',
    query: ActivityQuery,
    handle: async (call) => {
      // First use binds the wallet, and this route needs first use done.
      const wallet = call.user.walletAddress as Address | null;
      if (wallet === null) return refuse('onboarding_required');
      const cursor = call.input.cursor === undefined ? FIRST_PAGE : decodeCursor(call.input.cursor);
      if (cursor === null) return refuse('invalid_request');
      const decision = await budget(call.user.id);
      if (!decision.ok) return refuse('rate_limited');
      const signal = AbortSignal.any([call.signal, deadline()]);
      const page = await loadActivity(wallet, cursor, {
        store: dbActivityStore(call.db, call.user.id),
        chain: chainFor(process.env, signal, call.log),
        caches,
        log: call.log,
      });
      return answerOk(page);
    },
  });
}
