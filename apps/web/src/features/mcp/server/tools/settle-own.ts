import 'server-only';
import { isAddress } from '@solana/kit';
import { getUser, listOpenProposals, type Db } from '@voxsol/db';
import type { EnvSource } from '@/features/auth/public-env';
import { dbSendStore } from '@/features/send/server/db-store';
import { liveChain } from '@/features/send/server/live-deps';
import { settleOpenSends } from '@/features/send/server/open-sends';
import { dbSwapStore } from '@/features/swap/server/db-store';
import { liveSwapChain } from '@/features/swap/server/live-deps';
import { settleOpenSwaps } from '@/features/swap/server/open-swaps';
import { logServerError, logServerInfo } from '@/observability/server-log';
import { auditWriterFor } from '@/server/audit-trail';

/** How long a connected app waits for the chain. Past it, it is told what the records say. */
export const SETTLE_WITHIN_MS = 6_000;

/**
 * Settles this user's own sends and swaps the chain has decided, by the same
 * rule as their page's own routes, before a connected app is told where they
 * stand. The page normally asks for that itself. It can't once the person
 * has closed it right after approving, and the app would then hear "on its
 * way" until the daily job. Nothing on its way costs one read. A failing RPC
 * is logged, and the answer goes out with what is on record.
 */
export async function settleOwnPayments(db: Db, userId: string, env: EnvSource): Promise<void> {
  const open = await listOpenProposals(db, userId);
  if (!open.some((proposal) => proposal.status === 'submitted')) return;
  const signal = AbortSignal.timeout(SETTLE_WITHIN_MS);
  const context = { db, audit: auditWriterFor(userId, logServerInfo) };
  const log = logServerError;
  const known = (await getUser(db, userId))?.walletAddress ?? null;
  const wallet = known !== null && isAddress(known) ? known : null;
  const sends = { store: dbSendStore(context), chain: liveChain(env, signal, log), log };
  await settleOpenSends(sends, { id: userId, wallet });
  if (wallet === null) return;
  const swaps = { store: dbSwapStore(context), chain: liveSwapChain(env, signal, log), log };
  await settleOpenSwaps(swaps, { id: userId, wallet });
}
