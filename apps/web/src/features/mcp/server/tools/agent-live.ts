import 'server-only';
import {
  cancelAgentRequest,
  createAgentRequest,
  DbError,
  listGrantAgentRequests,
  listSendSwapActivity,
  pauseAgentRequests,
  type AgentActivity,
  type CreatedAgentRequest,
  type Db,
  type GrantRequest,
} from '@voxsol/db';
import { aiPausedByApp } from '@/features/agent-requests/server/ai-paused';
import { settleUserClaims } from '@/features/allowance/server/settle-claims';
import type { EnvSource } from '@/features/auth/public-env';
import { settleOwnPayments } from './settle-own';
import type {
  AgentActivityRow,
  AgentDeps,
  AgentSendAsk,
  AgentStatusRow,
  AgentSwapAsk,
  AskResult,
  CreatedAsk,
} from './tool-kit';

function createdOf(row: CreatedAgentRequest): CreatedAsk {
  return {
    id: row.id,
    expiresAt: row.expiresAt.toISOString(),
    contactEnding: row.contactEnding,
    secondsLeft: row.secondsLeft,
  };
}

function refusalOf(error: unknown): AskResult | null {
  if (!(error instanceof DbError)) return null;
  if (error.code === 'agent_paused') return 'paused';
  if (error.code === 'deletion_requested') return 'deleting';
  if (error.code === 'agent_request_limit_pending' || error.code === 'agent_request_limit_hourly') {
    return 'limited';
  }
  if (error.code === 'contact_not_found') return 'unknown_contact';
  return null;
}

async function attempt(work: () => Promise<CreatedAsk>): Promise<AskResult> {
  try {
    return await work();
  } catch (error) {
    const refusal = refusalOf(error);
    if (refusal === null) throw error;
    return refusal;
  }
}

function statusOf(row: GrantRequest): AgentStatusRow {
  return {
    id: row.id,
    kind: row.kind,
    from: row.from,
    to: row.to,
    token: row.token,
    amount: row.amount,
    unit: row.unit,
    status: row.status,
    secondsLeft: row.secondsLeft,
    contactEnding: row.contactEnding,
    proposalStatus: row.proposalStatus,
    allowancePaid: row.allowancePaid,
    allowanceClaimed: row.allowanceClaimed,
  };
}

function activityOf(row: AgentActivity): AgentActivityRow {
  return {
    kind: row.kind,
    status: row.status,
    createdAt: row.createdAt,
    recipientEnding: row.recipientEnding,
    movements: row.movements.map((movement) => ({
      direction: movement.direction,
      mint: movement.mint,
      amount: movement.amount,
    })),
  };
}

function createSwap(
  db: Db,
  userId: string,
  grantId: string,
  clientName: string,
  ask: AgentSwapAsk,
) {
  return attempt(() =>
    createAgentRequest(db, userId, {
      kind: 'swap',
      from: ask.from,
      to: ask.to,
      amount: ask.amount,
      unit: ask.unit,
      grantId,
      clientName,
    }).then(createdOf),
  );
}

function createSend(
  db: Db,
  userId: string,
  grantId: string,
  clientName: string,
  ask: AgentSendAsk,
) {
  return attempt(() =>
    createAgentRequest(db, userId, {
      kind: 'send',
      token: ask.token,
      amount: ask.amount,
      unit: ask.unit,
      contactId: ask.contactId,
      grantId,
      clientName,
    }).then(createdOf),
  );
}

/**
 * The ask tools against @voxsol/db. The app pause is read when a tool runs.
 * Where something stands is told after asking the chain (settle-own.ts).
 */
export function liveAgent(db: Db, env: EnvSource): AgentDeps {
  return {
    appPaused: () => aiPausedByApp(env),
    createSwap: (userId, grantId, clientName, ask) =>
      createSwap(db, userId, grantId, clientName, ask),
    createSend: (userId, grantId, clientName, ask) =>
      createSend(db, userId, grantId, clientName, ask),
    cancel: (userId, grantId, requestId) => cancelAgentRequest(db, userId, grantId, requestId),
    pause: (userId) => pauseAgentRequests(db, userId, 'client'),
    list: async (userId, grantId) => {
      await settleOwnPayments(db, userId, env);
      await settleUserClaims(db, userId, env);
      return (await listGrantAgentRequests(db, userId, grantId)).map(statusOf);
    },
    activity: async (userId) => {
      await settleOwnPayments(db, userId, env);
      return (await listSendSwapActivity(db, userId)).map(activityOf);
    },
  };
}
