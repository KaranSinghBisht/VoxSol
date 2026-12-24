import 'server-only';
import { listSubmittedSends, type Db, type SubmittedSend } from '@voxsol/db';
import type { EnvSource } from '@/features/auth/public-env';
import { dbSendStore } from '@/features/send/server/db-store';
import type { ServerChain } from '@/features/send/server/deps';
import { liveChain } from '@/features/send/server/live-deps';
import { ChainFault } from '@/features/send/server/result';
import { settleSubmitted } from '@/features/send/server/status';
import { readStoredSend } from '@/features/send/server/stored-proposal';
import { logServerError, logServerInfo, type ServerLog } from '@/observability/server-log';
import { auditWriterFor } from '@/server/audit-trail';

/**
 * Sends settled at most per run, the longest waiting first. A user has one
 * on its way at a time, and the routes settle a user's own whenever the
 * app asks (GET /api/sends and GET /api/sends/{id}); this run is for users
 * who closed the app right after approving and haven't come back.
 */
export const SETTLE_PER_RUN = 25;

/** No new send is started past this much of the run (the route may run 300 seconds). */
export const SETTLE_BUDGET_MS = 120_000;

export interface SettleSendsDeps {
  readonly list: (db: Db, limit: number) => Promise<SubmittedSend[]>;
  /** The server's RPC for the run. */
  readonly chain: (env: EnvSource, log: ServerLog) => ServerChain;
  /** Faults: an RPC that gave no usable answer, a key that can't be used. */
  readonly log: ServerLog;
  /** The audit chain's secondary lines. */
  readonly logInfo: ServerLog;
  /** Milliseconds, from any start: the run's time budget. */
  readonly elapsed: () => number;
}

const LIVE: SettleSendsDeps = {
  list: listSubmittedSends,
  chain: (env, log) => liveChain(env, new AbortController().signal, log),
  log: logServerError,
  logInfo: logServerInfo,
  elapsed: () => performance.now(),
};

/**
 * Settles submitted sends nobody is following, by the same rule as the
 * status route (features/send/server/status.ts): final or failed only
 * once the server's RPC proves it, each with its ledger and audit entries
 * in one transaction under the proposal's lock. At most SETTLE_PER_RUN,
 * none started past SETTLE_BUDGET_MS. A send the RPC can't read is left
 * for the next run and counted in one log line. One the database won't
 * settle never holds up those behind it: they are settled first, and then
 * its failure is thrown, so the run still says it failed. Returns how many
 * were settled.
 */
export async function settleSends(
  db: Db,
  env: EnvSource,
  deps: SettleSendsDeps = LIVE,
): Promise<number> {
  const started = deps.elapsed();
  const chain = deps.chain(env, deps.log);
  let settled = 0;
  let unreadable = 0;
  const failures: unknown[] = [];
  for (const { userId, proposal } of await deps.list(db, SETTLE_PER_RUN)) {
    if (deps.elapsed() - started > SETTLE_BUDGET_MS) break;
    const send = readStoredSend(proposal);
    if (send === null || send.transactionSignature === null) continue;
    const store = dbSendStore({ db, audit: auditWriterFor(userId, deps.logInfo) });
    try {
      const now = await settleSubmitted(
        { store, chain, log: deps.log },
        userId,
        send,
        send.transactionSignature,
      );
      if (now.status !== 'submitted') settled += 1;
    } catch (error) {
      if (error instanceof ChainFault) unreadable += 1;
      else failures.push(error);
    }
  }
  if (unreadable > 0) deps.log('jobs.settle_unreadable', { unreadable });
  if (failures.length > 0) {
    deps.log('jobs.settle_failed', { failed: failures.length, settled });
    throw failures[0];
  }
  return settled;
}
