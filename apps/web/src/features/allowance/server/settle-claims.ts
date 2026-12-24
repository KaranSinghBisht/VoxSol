import 'server-only';
import {
  listEveryUnpaidAllowanceClaim,
  listUnpaidAllowanceClaims,
  releaseAllowanceClaim,
  type Db,
  type ReleaseReason,
  type UnpaidClaim,
} from '@voxsol/db';
import type { EnvSource } from '@/features/auth/public-env';
import {
  createServerChain,
  type ServerChainConnection,
  type ServerSignatureState,
} from '@/features/chain/server/server-chain';
import { ServerRpcError, type ServerRpcOptions } from '@/features/chain/server/server-rpc';
import { readPortfolioKeys } from '@/features/portfolio/server/env';
import { describeError } from '@/observability/error-detail';
import { logServerError } from '@/observability/server-log';
import { provePaidAsk } from './landed-read';

function rpcOf(env: EnvSource, signal?: AbortSignal): ServerRpcOptions | null {
  const keys = readPortfolioKeys(env);
  if (!keys.ok) return null;
  return { apiKey: keys.keys.helius, signal: signal ?? AbortSignal.any([]) };
}

async function oneClaim(
  db: Db,
  row: UnpaidClaim,
  chain: ServerChainConnection,
  options: ServerRpcOptions,
): Promise<number> {
  let state: ServerSignatureState;
  try {
    state = await chain.signatureStatus(row.signature);
  } catch (error) {
    if (error instanceof ServerRpcError) return 0;
    throw error;
  }
  if (state.state === 'pending') return 0;
  if (state.state === 'not_found') return counted(db, row, 'absent');
  if (state.failed) return counted(db, row, 'failed');
  const marked = await provePaidAsk(db, row.userId, row.signature, options);
  return marked === 'marked' || marked === 'already' ? 1 : 0;
}

async function counted(db: Db, row: UnpaidClaim, reason: ReleaseReason): Promise<number> {
  const released = await releaseAllowanceClaim(db, row.userId, row.signature, reason);
  return released === 'released' ? 1 : 0;
}

interface SettledRows {
  readonly count: number;
  /** What the claims that could not be settled threw: each is left as it was. */
  readonly failures: readonly unknown[];
}

/** One claim that can't be settled, for whatever reason, never stops the ones behind it. */
async function settleRows(
  db: Db,
  rows: readonly UnpaidClaim[],
  options: ServerRpcOptions,
  finished: () => boolean = () => false,
): Promise<SettledRows> {
  const chain = createServerChain(options);
  const failures: unknown[] = [];
  let count = 0;
  for (const row of rows) {
    if (finished()) break;
    try {
      count += await oneClaim(db, row, chain, options);
    } catch (error) {
      failures.push(error);
    }
  }
  return { count, failures };
}

/**
 * Proves or releases this user's unpaid claims. No Helius key means nothing
 * is asked of the chain and nothing is read. One signature that the node
 * cannot answer is skipped. A finalized success that does not match stays claimed.
 * One the database won't settle is logged and left to the daily job: it never
 * takes the inbox, or Claude's list, away from the user.
 */
export async function settleUserClaims(
  db: Db,
  userId: string,
  env: EnvSource,
  signal?: AbortSignal,
): Promise<number> {
  const options = rpcOf(env, signal);
  if (options === null) return 0;
  const rows = await listUnpaidAllowanceClaims(db, userId);
  const { count, failures } = await settleRows(db, rows, options);
  for (const error of failures) {
    logServerError('allowance.settle_skipped', { error: describeError(error) });
  }
  return count;
}

/**
 * No new claim starts after this much of the daily job. A claim already
 * started finishes. Sends and swaps may each use 120 seconds and this route
 * may run 300, so fifty reads at about eight seconds each would run past
 * that limit. Forty seconds keeps this step short, but it does not make the
 * whole run fit: in a long Helius outage the items already started can
 * still carry the run past 300 seconds. Erasure runs before the settles so
 * it is never the step that is cut off. The inbox pass is capped at three
 * and does not use this budget.
 */
export const CLAIMS_BUDGET_MS = 40_000;

/**
 * The same pass for every user, from the daily job. A claim the database
 * won't settle is thrown only after the ones behind it, so the job alerts.
 */
export async function settleAllClaims(
  db: Db,
  env: EnvSource,
  elapsed: () => number = () => performance.now(),
): Promise<number> {
  const options = rpcOf(env);
  if (options === null) return 0;
  const started = elapsed();
  const rows = await listEveryUnpaidAllowanceClaim(db);
  const finished = () => elapsed() - started > CLAIMS_BUDGET_MS;
  const { count, failures } = await settleRows(db, rows, options, finished);
  if (failures.length > 0) throw failures[0];
  return count;
}
