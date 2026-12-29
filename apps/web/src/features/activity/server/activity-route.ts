import 'server-only';
import type { Address } from '@solana/kit';
import type { EnvSource } from '@/features/auth/public-env';
import { createRequestBudget, type RequestBudget } from '@/security/request-budget';
import type { ServerLog } from '@/observability/server-log';
import { answerOk, refuse } from '@/server/route-answers';
import { readRoute, type UserRoute } from '@/server/user-route';
import { ACTIVITY_ERRORS, ActivityQuery, type ActivityError } from '../contract';
import { createChainCaches, type ActivityChain, type ChainCaches } from './chain-reads';
import { decodeCursor, FIRST_PAGE, type ListingCursor } from './cursor';
import { createCursorMemory, type CursorMemory } from './issued-cursors';
import { dbActivityStore, liveActivityChain } from './live-deps';
import { loadActivity, loadLedgerAlone, type LoadDeps } from './load-activity';
import { INSTANCE_LIMITER, limitedChain, type CallLimiter } from './rpc-limiter';

/** How long a page waits for the chain before it shows the ledger alone. */
export const CHAIN_DEADLINE_MS = 5_000;

/**
 * Pages per user, on top of the kit's read budget (every page costs one
 * read there too): 3 back to back, then 20 a minute, and 200 a day. Each
 * page can cost up to 23 of the RPC plan's credits (chain-reads.ts). Per
 * server instance, like the kit's budgets: a shared store is a follow-up
 * (README.md).
 */
export const ACTIVITY_LIMITS = { burst: 3, perMinute: 20 } as const;
export const DAILY_PAGES = 200;

export interface ActivityRouteDeps {
  /** The server's RPC for one page; Helius over HELIUS_API_KEY by default. */
  readonly chainFor?: (env: EnvSource, signal: AbortSignal, log: ServerLog) => ActivityChain;
  /** When the chain's reads give up; CHAIN_DEADLINE_MS from now by default. */
  readonly chainDeadline?: () => AbortSignal;
  /** Every provider call takes its turn here; this instance's limiter by default. */
  readonly limiter?: CallLimiter;
  readonly caches?: ChainCaches;
  readonly budget?: RequestBudget;
  readonly dailyBudget?: RequestBudget;
  readonly cursors?: CursorMemory;
}

/** The page's starting point: the first page, or a cursor this instance handed this user. */
function startOf(
  text: string | undefined,
  userId: string,
  cursors: CursorMemory,
): ListingCursor | Extract<ActivityError, 'invalid_request' | 'cursor_expired'> {
  if (text === undefined) return FIRST_PAGE;
  const cursor = decodeCursor(text);
  if (cursor === null) return 'invalid_request';
  return cursors.knows(userId, text) ? cursor : 'cursor_expired';
}

/** Both page budgets: the daily one is charged only once the burst one allows. */
async function withinBudgets(userId: string, budgets: readonly RequestBudget[]) {
  for (const budget of budgets) if (!(await budget(userId)).ok) return false;
  return true;
}

/**
 * GET /api/activity[?cursor=...]: the signed-in user's sends, swaps and
 * receives, newest first (README.md). The wallet is the one first use
 * bound to the account, never a parameter: the query takes only a cursor,
 * so no request can ask about another wallet. `?only=ledger` answers with
 * the ledger's newest entries alone. It costs the RPC plan one credit at
 * most, so the kit's read budget is its only one.
 */
export function activityRoute(deps: ActivityRouteDeps = {}): UserRoute {
  const caches = deps.caches ?? createChainCaches();
  const budgets = [
    deps.budget ?? createRequestBudget(ACTIVITY_LIMITS),
    deps.dailyBudget ?? createRequestBudget({ burst: DAILY_PAGES, perMinute: DAILY_PAGES / 1440 }),
  ];
  const cursors = deps.cursors ?? createCursorMemory();
  const chainFor = deps.chainFor ?? liveActivityChain;
  const limiter = deps.limiter ?? INSTANCE_LIMITER;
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
      const loading = (): LoadDeps => {
        const signal = AbortSignal.any([call.signal, deadline()]);
        const chain = limitedChain(chainFor(process.env, signal, call.log), limiter, signal);
        return { store: dbActivityStore(call.db, call.user.id), chain, caches, log: call.log };
      };
      if (call.input.only === 'ledger') return answerOk(await loadLedgerAlone(wallet, loading()));
      const start = startOf(call.input.cursor, call.user.id, cursors);
      if (typeof start === 'string') return refuse(start);
      if (!(await withinBudgets(call.user.id, budgets))) return refuse('rate_limited');
      const page = await loadActivity(wallet, start, loading());
      if (page.cursor !== null) cursors.remember(call.user.id, page.cursor);
      return answerOk(page);
    },
  });
}
