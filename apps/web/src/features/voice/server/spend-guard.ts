import 'server-only';
import {
  DbError,
  readSpendStanding,
  reserveSpend,
  settleSpend,
  spendCost,
  type Db,
  type SpendKind,
} from '@voxsol/db';
import type { ServerLog } from '@/observability/server-log';
import type { VoiceStatus } from '../contract';
import { MAX_RECORDING_SECONDS } from '../limits';
import type { ProviderResult } from './sarvam-client';

/** The voice routes' fixed codes for a call the spend guard refused. */
export type SpendRefusal = 'voice_daily_limit' | 'voice_budget_spent';

export type GuardedCall<T> =
  | { readonly kind: 'refused'; readonly error: SpendRefusal }
  | { readonly kind: 'called'; readonly result: ProviderResult<T> };

/**
 * The units a call is settled to: what the provider says it used, never
 * above the reservation, when the call can tell (a model counts its
 * tokens); otherwise all it reserved; none only when it cannot have been billed.
 */
function usedUnits<T>(
  result: ProviderResult<T>,
  reserved: number,
  counted?: (value: T) => number,
): number {
  if (!result.ok) return result.billed ? reserved : 0;
  return counted === undefined ? reserved : Math.min(reserved, counted(result.value));
}

/**
 * Runs one paid call under the spend guard (@voxsol/db, migration 0015):
 * reserves what it can cost at most, refuses with a fixed code when the
 * user's day or the app's month would pass its limit, otherwise makes the
 * call and settles it. The reservation commits on the pool before the call
 * starts. Only a call that cannot have been billed (the provider turned it
 * away by key, credit or rate: 401, 402, 403, 429, sarvam-client.ts) is
 * settled to nothing; every other outcome (an answer, any other 4xx, a
 * timeout, an outage) keeps all it reserved. If settling fails, the
 * reservation stays: the guard then counts too much, never too little.
 */
export async function guardedCall<T>(
  db: Db,
  userId: string,
  spend: { readonly kind: SpendKind; readonly units: number },
  call: () => Promise<ProviderResult<T>>,
  log: ServerLog,
  counted?: (value: T) => number,
): Promise<GuardedCall<T>> {
  const reservation = await reserveSpend(db, userId, spend);
  if (reservation.outcome !== 'reserved') {
    const error =
      reservation.outcome === 'daily_limit' ? 'voice_daily_limit' : 'voice_budget_spent';
    return { kind: 'refused', error };
  }
  const result = await call();
  try {
    await settleSpend(db, userId, reservation.callId, usedUnits(result, spend.units, counted));
  } catch (error) {
    if (!(error instanceof DbError)) throw error;
    log('voice.settle_failed', { kind: spend.kind, code: error.code });
  }
  return { kind: 'called', result };
}

/** The cost of the longest recording: what a user needs left to start a turn. */
const TURN_COST = spendCost('speech_to_text', MAX_RECORDING_SECONDS);

/** Whether the user can start a voice turn now, as the status route says it. */
export async function voiceState(db: Db, userId: string): Promise<VoiceStatus['state']> {
  const standing = await readSpendStanding(db, userId);
  if (standing.monthSpent + TURN_COST > standing.monthlyBudget) return 'budget_spent';
  if (standing.daySpent + TURN_COST > standing.dailyLimit) return 'daily_limit';
  return 'ready';
}
