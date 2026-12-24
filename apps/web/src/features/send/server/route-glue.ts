import 'server-only';
import { isAddress } from '@solana/kit';
import { databaseClock, DbError } from '@voxsol/db';
import { aiPausedByApp } from '@/features/agent-requests/server/ai-paused';
import { onboardingStateOf } from '@/features/onboarding/server/onboarding-state';
import type { ServerLog } from '@/observability/server-log';
import { answerOk, KIT_ERRORS, refuse, type JsonBody } from '@/server/route-answers';
import type { HandlerAnswer, UserCall } from '@/server/user-route';
import { SEND_ERRORS, type SendErrorBody } from '../contract';
import type { PricedSnapshot, SaveOutcome, SendServerDeps, SendUser, ServerChain } from './deps';
import { dbSendStore, type SaveRunner } from './db-store';
import { liveChain, livePrices, SEND_COMPUTE_UNIT_PRICE } from './live-deps';
import type { SendResult } from './result';

/** Every code a send route answers with: the contract's, over the kit's own. */
export const SEND_ROUTE_ERRORS = { ...KIT_ERRORS, ...SEND_ERRORS } as const;
export type SendRouteError = keyof typeof SEND_ROUTE_ERRORS;

export type SendCall<Input, Params> = UserCall<Input, Params, SendRouteError>;
export type SendAnswer = HandlerAnswer<SendRouteError>;

/** What the send routes take besides the kit's deps: stand-ins in tests, live sources by default. */
export interface SendRouteDeps {
  /** The server's RPC for one request; Helius over HELIUS_API_KEY by default. */
  readonly chain?: (signal: AbortSignal, log: ServerLog) => ServerChain;
  /** Prices for the cap; the portfolio's sources by default. */
  readonly prices?: () => Promise<PricedSnapshot>;
  readonly computeUnitPrice?: bigint;
}

/** The signed-in user as the steps take them, from the kit's stored row. */
export function sendUser(call: SendCall<unknown, unknown>): SendUser {
  const wallet = call.user.walletAddress;
  return {
    id: call.user.id,
    wallet: wallet !== null && isAddress(wallet) ? wallet : null,
    onboarded: onboardingStateOf(call.user) === 'done',
  };
}

/**
 * The steps' dependencies for one request: the store over @voxsol/db with
 * the kit's audit writer, the server's RPC stopped by the request's
 * signal, screening through the kit (its `clear_only` rule on the routes
 * that screen), and the database's clock read once at the start.
 */
export async function stepDeps(
  call: SendCall<unknown, unknown>,
  deps: SendRouteDeps,
  runSave?: SaveRunner,
): Promise<SendServerDeps> {
  const now = (await databaseClock(call.db)).getTime();
  const store = dbSendStore({
    db: call.db,
    audit: call.audit,
    appPaused: aiPausedByApp(process.env),
    ...(runSave === undefined ? {} : { runSave }),
  });
  const chainFor = deps.chain ?? ((signal, log) => liveChain(process.env, signal, log));
  return {
    store,
    chain: chainFor(call.signal, call.log),
    screen: async (addresses) => (await call.screen(addresses)).verdict,
    prices: deps.prices ?? (() => livePrices(process.env)),
    clock: () => now,
    computeUnitPrice: deps.computeUnitPrice ?? SEND_COMPUTE_UNIT_PRICE,
    log: call.log,
  };
}

/** The figures beside a refusal's code (contract.ts, SendErrorBody), if any. */
function figuresOf(body: SendErrorBody) {
  const figures: Record<string, string> = {};
  if (body.valueInr !== undefined) figures.valueInr = body.valueInr;
  if (body.maxSol !== undefined) figures.maxSol = body.maxSol;
  if (body.minSol !== undefined) figures.minSol = body.minSol;
  return Object.keys(figures).length === 0 ? undefined : figures;
}

/**
 * A step's result as the kit's answer. On an idempotent route the ok
 * answer must be the very one the kit stored under the key (`kept`), or
 * the kit refuses it as a bug.
 */
export function answerOf<T>(result: SendResult<T>, kept: SendAnswer | null = null): SendAnswer {
  if (!result.ok) return refuse(result.body.error, figuresOf(result.body));
  if (kept !== null && kept.ok && kept.body === result.value) return kept;
  return answerOk(result.value as JsonBody, result.status);
}

/** What the plan's save came to inside the kit's transaction, kept for the route's answer. */
export interface SaveRecord {
  answer: SendAnswer | null;
  /** The key's race lost: the kit sends the first request's answer when the route rethrows it. */
  raced: DbError | null;
}

/**
 * The plan's save inside the kit's transaction, so the answer is stored
 * under the request's idempotency key with the proposal, or rolled back
 * with it on a refusal.
 */
export function savingIn(call: SendCall<unknown, unknown>, record: SaveRecord): SaveRunner {
  return async (work) => {
    const holder: { outcome: SaveOutcome | null } = { outcome: null };
    try {
      const answered = await call.transaction(async (tx) => {
        const saved = await work(tx);
        holder.outcome = saved;
        if (saved.ok) return answerOk(saved.response as JsonBody, 201);
        return refuse(saved.reason === 'contact_gone' ? 'contact_changed' : saved.reason);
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
