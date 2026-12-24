import 'server-only';
import { getUser, listSubmittedProposals, type Db, type SubmittedProposal } from '@voxsol/db';
import type { EnvSource } from '@/features/auth/public-env';
import { dbSwapStore } from '@/features/swap/server/db-store';
import type { SwapChain } from '@/features/swap/server/deps';
import { liveSwapChain } from '@/features/swap/server/live-deps';
import { ChainFault } from '@/features/swap/server/result';
import { settleSubmitted } from '@/features/swap/server/status';
import { readStoredSwap } from '@/features/swap/server/stored-swap';
import { logServerError, logServerInfo, type ServerLog } from '@/observability/server-log';
import { auditWriterFor } from '@/server/audit-trail';
import { SETTLE_BUDGET_MS, SETTLE_PER_RUN } from './settle-sends';

export interface SettleSwapsDeps {
  readonly list: (db: Db, limit: number) => Promise<SubmittedProposal[]>;
  /** The user's verified wallet, which a swap is searched for by its signature. */
  readonly walletOf: (db: Db, userId: string) => Promise<string | null>;
  readonly chain: (env: EnvSource, log: ServerLog) => SwapChain;
  readonly log: ServerLog;
  readonly logInfo: ServerLog;
  readonly elapsed: () => number;
}

/** The user's verified wallet, from @voxsol/db. */
async function walletOf(db: Db, userId: string): Promise<string | null> {
  return (await getUser(db, userId))?.walletAddress ?? null;
}

const LIVE: SettleSwapsDeps = {
  list: (db, limit) => listSubmittedProposals(db, 'swap', limit),
  walletOf,
  chain: (env, log) => liveSwapChain(env, new AbortController().signal, log),
  log: logServerError,
  logInfo: logServerInfo,
  elapsed: () => performance.now(),
};

/**
 * Settles submitted swaps nobody is following, by the same rule as the
 * status route (features/swap/server/status.ts): final or failed only once
 * the server's RPC proves it, each with its ledger and audit entries in
 * one transaction under the proposal's lock. At most SETTLE_PER_RUN, none
 * started past SETTLE_BUDGET_MS; a swap the RPC can't read waits for the
 * next run, counted in one log line. As for sends, one the database won't
 * settle is thrown only after those behind it. Returns how many were
 * settled.
 */
export async function settleSwaps(
  db: Db,
  env: EnvSource,
  deps: SettleSwapsDeps = LIVE,
): Promise<number> {
  const started = deps.elapsed();
  const chain = deps.chain(env, deps.log);
  let settled = 0;
  let unreadable = 0;
  const failures: unknown[] = [];
  for (const { userId, proposal } of await deps.list(db, SETTLE_PER_RUN)) {
    if (deps.elapsed() - started > SETTLE_BUDGET_MS) break;
    const swap = readStoredSwap(proposal);
    const wallet = await deps.walletOf(db, userId);
    if (swap === null || wallet === null) continue;
    const store = dbSwapStore({ db, audit: auditWriterFor(userId, deps.logInfo) });
    try {
      const now = await settleSubmitted(
        { store, chain, log: deps.log },
        { id: userId, wallet },
        swap,
      );
      if (now.status !== 'submitted') settled += 1;
    } catch (error) {
      if (error instanceof ChainFault) unreadable += 1;
      else failures.push(error);
    }
  }
  if (unreadable > 0) deps.log('jobs.settle_swaps_unreadable', { unreadable });
  if (failures.length > 0) {
    deps.log('jobs.settle_swaps_failed', { failed: failures.length, settled });
    throw failures[0];
  }
  return settled;
}
