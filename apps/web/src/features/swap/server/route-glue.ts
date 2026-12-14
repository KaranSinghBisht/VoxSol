import 'server-only';
import { isAddress } from '@solana/kit';
import { databaseClock, DbError } from '@voxsol/db';
import { aiPausedByApp } from '@/features/agent-requests/server/ai-paused';
import { onboardingStateOf } from '@/features/onboarding/server/onboarding-state';
import type { PricedSnapshot } from '@/features/send/server/deps';
import { livePrices } from '@/features/send/server/live-deps';
import { logServerInfo, type ServerLog } from '@/observability/server-log';
import { answerOk, KIT_ERRORS, refuse, type JsonBody } from '@/server/route-answers';
import type { HandlerAnswer, UserCall } from '@/server/user-route';
import { SWAP_ERRORS } from '../contract';
import type { SaveOutcome, SwapChain, SwapJupiter, SwapServerDeps, SwapUser } from './deps';
import { dbSwapStore, type SaveRunner } from './db-store';
import { liveJupiter, liveSwapChain } from './live-deps';
import type { SwapResult } from './result';

/** Every code a swap route answers with: the contract's, over the kit's own. */
export const SWAP_ROUTE_ERRORS = { ...KIT_ERRORS, ...SWAP_ERRORS } as const;
export type SwapRouteError = keyof typeof SWAP_ROUTE_ERRORS;

export type SwapCall<Input, Params> = UserCall<Input, Params, SwapRouteError>;
export type SwapAnswer = HandlerAnswer<SwapRouteError>;

/** What the swap routes take besides the kit's deps: stand-ins in tests, live sources by default. */
export interface SwapRouteDeps {
  readonly chain?: (signal: AbortSignal, log: ServerLog) => SwapChain;
  readonly jupiter?: (log: ServerLog) => SwapJupiter;
  readonly prices?: () => Promise<PricedSnapshot>;
}

export function swapUser(call: SwapCall<unknown, unknown>): SwapUser {
  const wallet = call.user.walletAddress;
  return {
    id: call.user.id,
    wallet: wallet !== null && isAddress(wallet) ? wallet : null,
    onboarded: onboardingStateOf(call.user) === 'done',
  };
}

/** The steps' dependencies for one request, as sends' (features/send/server/route-glue.ts). */
export async function stepDeps(
  call: SwapCall<unknown, unknown>,
  deps: SwapRouteDeps,
  runSave?: SaveRunner,
): Promise<SwapServerDeps> {
  const now = (await databaseClock(call.db)).getTime();
  const store = dbSwapStore({
    db: call.db,
    audit: call.audit,
    appPaused: aiPausedByApp(process.env),
    ...(runSave === undefined ? {} : { runSave }),
  });
  const chainFor = deps.chain ?? ((signal, log) => liveSwapChain(process.env, signal, log));
  const jupiterFor = deps.jupiter ?? ((log) => liveJupiter(process.env, log));
  return {
    store,
    chain: chainFor(call.signal, call.log),
    jupiter: jupiterFor(call.log),
    screen: async (addresses) => (await call.screen(addresses)).verdict,
    prices: deps.prices ?? (() => livePrices(process.env)),
    clock: () => now,
    log: call.log,
    info: logServerInfo,
  };
}

function figuresOf(body: {
  readonly valueInr?: string;
  readonly maxSol?: string;
  readonly feePercent?: string;
}) {
  const figures: Record<string, string> = {};
  if (body.valueInr !== undefined) figures.valueInr = body.valueInr;
  if (body.maxSol !== undefined) figures.maxSol = body.maxSol;
  if (body.feePercent !== undefined) figures.feePercent = body.feePercent;
  return Object.keys(figures).length === 0 ? undefined : figures;
}

/** A step's result as the kit's answer; on an idempotent route, the very one it stored. */
export function answerOf<T>(result: SwapResult<T>, kept: SwapAnswer | null = null): SwapAnswer {
  if (!result.ok) return refuse(result.body.error, figuresOf(result.body));
  if (kept !== null && kept.ok && kept.body === result.value) return kept;
  return answerOk(result.value as JsonBody, result.status);
}

export interface SaveRecord {
  answer: SwapAnswer | null;
  raced: DbError | null;
}

/** The plan's save inside the kit's transaction, so its answer is stored under the key with it. */
export function savingIn(call: SwapCall<unknown, unknown>, record: SaveRecord): SaveRunner {
  return async (work) => {
    const holder: { outcome: SaveOutcome | null } = { outcome: null };
    try {
      const answered = await call.transaction(async (tx) => {
        const saved = await work(tx);
        holder.outcome = saved;
        return saved.ok ? answerOk(saved.response as JsonBody, 201) : refuse(saved.reason);
      });
      if (answered.ok) record.answer = answered;
    } catch (error) {
      if (error instanceof DbError && error.code === 'idempotency_key_taken') record.raced = error;
      throw error;
    }
    if (holder.outcome === null) throw new Error('The save ran no work.');
    return holder.outcome;
  };
}
