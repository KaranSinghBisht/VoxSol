import 'server-only';
import {
  declineAgentRequest,
  pauseAgentRequests,
  readAgentInbox,
  resumeAgentRequests,
  type InboxRequest,
} from '@voxsol/db';
import * as z from 'zod';
import { settleUserClaims } from '@/features/allowance/server/settle-claims';
import { KIT_ERRORS } from '@/features/auth/api-errors';
import type { EnvSource } from '@/features/auth/public-env';
import { answerOk, refuse } from '@/server/route-answers';
import { readRoute, writeRoute, type UserRoute } from '@/server/user-route';

/** Codes these routes answer with, besides the kit's. */
export const AGENT_ERRORS = {
  ...KIT_ERRORS,
  /** Not this user's pending, unlinked, unexpired request. */
  request_gone: 409,
} as const;

type AgentError = keyof typeof AGENT_ERRORS;

const RequestParams = z.strictObject({ id: z.uuid() });

export interface AgentFlags {
  /** The Claude connection is on for this request's origin. */
  readonly claudeOn: boolean;
  /** AI_PAUSED is exactly 1. Wins over a pause row when both are set. */
  readonly appPaused: boolean;
}

function shown(request: InboxRequest) {
  return {
    id: request.id,
    kind: request.kind,
    from: request.from,
    to: request.to,
    token: request.token,
    amount: request.amount,
    unit: request.unit,
    contactId: request.contactId,
    contactName: request.contactName,
    contactAddress: request.contactAddress,
    clientName: request.clientName,
    createdAt: request.createdAt.toISOString(),
    expiresAt: request.expiresAt.toISOString(),
    secondsLeft: request.secondsLeft,
  };
}

/** GET /api/agent. Works with the Claude switch off: canAsk is then false. */
export function agentInboxRoute(flags: AgentFlags, env: EnvSource = {}): UserRoute {
  return readRoute<undefined, undefined, AgentError>({
    name: 'agent.inbox',
    routePath: '/api/agent/route',
    errors: AGENT_ERRORS,
    onboarding: 'required',
    handle: async (call) => {
      await settleUserClaims(call.db, call.user.id, env, call.signal);
      const inbox = await readAgentInbox(call.db, call.user.id);
      return answerOk({
        paused: flags.appPaused ? 'app' : inbox.pausedBy,
        canAsk: flags.claudeOn && inbox.canPropose,
        requests: inbox.requests.map(shown),
      });
    },
  });
}

/** POST /api/agent/requests/{id}/decline. A request that is not waiting is request_gone. */
export function declineRequestRoute(): UserRoute {
  return writeRoute<undefined, z.output<typeof RequestParams>, AgentError>({
    name: 'agent.decline',
    routePath: '/api/agent/requests/[id]/decline/route',
    errors: AGENT_ERRORS,
    onboarding: 'required',
    input: 'none',
    params: RequestParams,
    screening: 'none',
    idempotency: 'none',
    handle: async (call) => {
      const result = await declineAgentRequest(call.db, call.user.id, call.params.id);
      return result === 'declined' ? answerOk({ declined: true }) : refuse('request_gone');
    },
  });
}

/**
 * POST /api/agent/pause. The user's pause. Repeating it changes nothing
 * further. It never waits for somebody to sign new terms, as disconnecting
 * doesn't: Claude can go on asking meanwhile.
 */
export function pauseRequestsRoute(): UserRoute {
  return writeRoute<undefined, undefined, AgentError>({
    name: 'agent.pause',
    routePath: '/api/agent/pause/route',
    errors: AGENT_ERRORS,
    onboarding: 'not_required',
    input: 'none',
    screening: 'none',
    idempotency: 'none',
    handle: async (call) => {
      await pauseAgentRequests(call.db, call.user.id, 'user');
      return answerOk({ paused: true });
    },
  });
}

/** POST /api/agent/resume. Lifts the user's pause. Already running is still a success. */
export function resumeRequestsRoute(): UserRoute {
  return writeRoute<undefined, undefined, AgentError>({
    name: 'agent.resume',
    routePath: '/api/agent/resume/route',
    errors: AGENT_ERRORS,
    onboarding: 'required',
    input: 'none',
    screening: 'none',
    idempotency: 'none',
    handle: async (call) => {
      await resumeAgentRequests(call.db, call.user.id);
      return answerOk({ paused: false });
    },
  });
}
