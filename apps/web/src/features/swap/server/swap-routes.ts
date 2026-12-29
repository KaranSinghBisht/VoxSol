import 'server-only';
import * as z from 'zod';
import { readRoute, writeRoute, type UserRoute } from '@/server/user-route';
import { EmptyRequest, PlanRequest, ProposalId, SwapSubmitRequest } from '../contract';
import { cancelSwap, listOpenSwaps } from './open-swaps';
import { planSwap, type PlanInput } from './plan';
import { requoteSwap } from './requote';
import {
  answerOf,
  savingIn,
  stepDeps,
  SWAP_ROUTE_ERRORS,
  swapUser,
  type SaveRecord,
  type SwapAnswer,
  type SwapCall,
  type SwapRouteDeps,
} from './route-glue';
import { swapStatus } from './status';
import { submitSwap } from './submit';

const IdParams = z.object({ id: ProposalId });
type IdParams = z.infer<typeof IdParams>;

const COMMON = { errors: SWAP_ROUTE_ERRORS, onboarding: 'required' } as const;

async function plan(
  call: SwapCall<PlanInput, undefined>,
  deps: SwapRouteDeps,
): Promise<SwapAnswer> {
  const record: SaveRecord = { answer: null, raced: null };
  const result = await planSwap(
    swapUser(call),
    call.input,
    await stepDeps(call, deps, savingIn(call, record)),
  );
  if (record.raced !== null) throw record.raced;
  return answerOf(result, record.answer);
}

/**
 * POST /api/swaps: quotes and plans a swap (plan.ts). Screening
 * `clear_only` on the user's own wallet; an Idempotency-Key is required, so
 * a retry after a lost answer gets the stored proposal, never a second.
 */
export function planRoute(deps: SwapRouteDeps = {}): UserRoute {
  return writeRoute({
    ...COMMON,
    name: 'swaps.plan',
    routePath: '/api/swaps/route',
    input: PlanRequest,
    screening: 'clear_only',
    idempotency: 'required',
    handle: (call) => plan(call, deps),
  });
}

/** GET /api/swaps: the user's open swaps, then settles what the chain has decided. */
export function listRoute(deps: SwapRouteDeps = {}): UserRoute {
  return readRoute({
    ...COMMON,
    name: 'swaps.list',
    routePath: '/api/swaps/route',
    handle: async (call) =>
      answerOf(await listOpenSwaps(swapUser(call), await stepDeps(call, deps))),
  });
}

/** POST /api/swaps/{id}/transaction: a fresh quote (requote.ts), each call a distinct one. */
export function requoteRoute(deps: SwapRouteDeps = {}): UserRoute {
  return writeRoute({
    ...COMMON,
    name: 'swaps.requote',
    routePath: '/api/swaps/[id]/transaction/route',
    input: EmptyRequest,
    params: IdParams,
    screening: 'clear_only',
    idempotency: 'none',
    handle: async (call: SwapCall<unknown, IdParams>) =>
      answerOf(await requoteSwap(swapUser(call), call.params.id, await stepDeps(call, deps))),
  });
}

/** POST /api/swaps/{id}/submit: the signed transaction, handed to /execute at most once. */
export function submitRoute(deps: SwapRouteDeps = {}): UserRoute {
  return writeRoute({
    ...COMMON,
    name: 'swaps.submit',
    routePath: '/api/swaps/[id]/submit/route',
    input: SwapSubmitRequest,
    params: IdParams,
    screening: 'none',
    idempotency: 'none',
    handle: async (call) =>
      answerOf(
        await submitSwap(swapUser(call), call.params.id, call.input, await stepDeps(call, deps)),
      ),
  });
}

/** GET /api/swaps/{id}: where the swap stands, settled from the chain (status.ts). */
export function statusRoute(deps: SwapRouteDeps = {}): UserRoute {
  return readRoute({
    ...COMMON,
    name: 'swaps.status',
    routePath: '/api/swaps/[id]/route',
    params: IdParams,
    handle: async (call) =>
      answerOf(await swapStatus(swapUser(call), call.params.id, await stepDeps(call, deps))),
  });
}

/** POST /api/swaps/{id}/cancel: calls off a pending swap; twice answers the same. */
export function cancelRoute(deps: SwapRouteDeps = {}): UserRoute {
  return writeRoute({
    ...COMMON,
    name: 'swaps.cancel',
    routePath: '/api/swaps/[id]/cancel/route',
    input: EmptyRequest,
    params: IdParams,
    screening: 'none',
    idempotency: 'none',
    handle: async (call) =>
      answerOf(await cancelSwap(swapUser(call), call.params.id, await stepDeps(call, deps))),
  });
}
