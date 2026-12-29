import 'server-only';
import * as z from 'zod';
import { readRoute, writeRoute, type UserRoute } from '@/server/user-route';
import { EmptyRequest, PlanRequest, ProposalId, SubmitRequest } from '../contract';
import { cancelSend } from './cancel';
import { listOpenSends } from './open-sends';
import { planSend, type PlanInput } from './plan';
import { reissueSend } from './reissue';
import {
  answerOf,
  savingIn,
  SEND_ROUTE_ERRORS,
  sendUser,
  stepDeps,
  type SaveRecord,
  type SendAnswer,
  type SendCall,
  type SendRouteDeps,
} from './route-glue';
import { sendStatus } from './status';
import { submitSend } from './submit';

/** The path's `{id}`: one of our proposal UUIDs, or 400 invalid_request. */
const IdParams = z.object({ id: ProposalId });
type IdParams = z.infer<typeof IdParams>;

const COMMON = { errors: SEND_ROUTE_ERRORS, onboarding: 'required' } as const;

async function plan(
  call: SendCall<PlanInput, undefined>,
  deps: SendRouteDeps,
): Promise<SendAnswer> {
  const record: SaveRecord = { answer: null, raced: null };
  const result = await planSend(
    sendUser(call),
    call.input,
    await stepDeps(call, deps, savingIn(call, record)),
  );
  // Another request with this key committed first: the kit sends its answer.
  if (record.raced !== null) throw record.raced;
  return answerOf(result, record.answer);
}

/**
 * POST /api/sends: plans a send (server/plan.ts). Screening `clear_only`:
 * the wallet and every credited address must be clear. An Idempotency-Key
 * is required: a retry after an answer that never arrived gets the
 * proposal already stored, never a second one.
 */
export function planRoute(deps: SendRouteDeps = {}): UserRoute {
  return writeRoute({
    ...COMMON,
    name: 'sends.plan',
    routePath: '/api/sends/route',
    input: PlanRequest,
    screening: 'clear_only',
    idempotency: 'required',
    handle: (call) => plan(call, deps),
  });
}

/** GET /api/sends: the user's open sends, then settles what the chain has decided (open-sends.ts). */
export function listRoute(deps: SendRouteDeps = {}): UserRoute {
  return readRoute({
    ...COMMON,
    name: 'sends.list',
    routePath: '/api/sends/route',
    handle: async (call) =>
      answerOf(await listOpenSends(sendUser(call), await stepDeps(call, deps))),
  });
}

/**
 * POST /api/sends/{id}/transaction: a fresh transaction (reissue.ts).
 * Screening `clear_only`, as for the plan. No idempotency key: each call
 * issues a distinct transaction by design, a retry only takes one more of
 * the proposal's 20, and the browser signs only the one it checked.
 */
export function reissueRoute(deps: SendRouteDeps = {}): UserRoute {
  return writeRoute({
    ...COMMON,
    name: 'sends.reissue',
    routePath: '/api/sends/[id]/transaction/route',
    input: EmptyRequest,
    params: IdParams,
    screening: 'clear_only',
    idempotency: 'none',
    handle: async (call: SendCall<unknown, IdParams>) =>
      answerOf(await reissueSend(sendUser(call), call.params.id, await stepDeps(call, deps))),
  });
}

/**
 * POST /api/sends/{id}/submit: the signed transaction (submit.ts). No
 * idempotency key: the database's claim lets exactly one submit send, and
 * a retry reports the send as it stands.
 */
export function submitRoute(deps: SendRouteDeps = {}): UserRoute {
  return writeRoute({
    ...COMMON,
    name: 'sends.submit',
    routePath: '/api/sends/[id]/submit/route',
    input: SubmitRequest,
    params: IdParams,
    screening: 'none',
    idempotency: 'none',
    handle: async (call) =>
      answerOf(
        await submitSend(sendUser(call), call.params.id, call.input, await stepDeps(call, deps)),
      ),
  });
}

/** GET /api/sends/{id}: where the send stands, settled from the chain (status.ts). */
export function statusRoute(deps: SendRouteDeps = {}): UserRoute {
  return readRoute({
    ...COMMON,
    name: 'sends.status',
    routePath: '/api/sends/[id]/route',
    params: IdParams,
    handle: async (call) =>
      answerOf(await sendStatus(sendUser(call), call.params.id, await stepDeps(call, deps))),
  });
}

/** POST /api/sends/{id}/cancel: calls off a pending send (cancel.ts); twice answers the same. */
export function cancelRoute(deps: SendRouteDeps = {}): UserRoute {
  return writeRoute({
    ...COMMON,
    name: 'sends.cancel',
    routePath: '/api/sends/[id]/cancel/route',
    input: EmptyRequest,
    params: IdParams,
    screening: 'none',
    idempotency: 'none',
    handle: async (call) =>
      answerOf(await cancelSend(sendUser(call), call.params.id, await stepDeps(call, deps))),
  });
}
