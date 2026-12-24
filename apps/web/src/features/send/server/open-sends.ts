import 'server-only';
import { describeError } from '@/observability/error-detail';
import { MAX_OPEN_SENDS, type OpenSendJson, type OpenSendsJson } from '../contract';
import type { SendServerDeps, SendUser, StoredSend } from './deps';
import { statusOf } from './proposal-status';
import { answer, ChainFault, guarded, type SendResult } from './result';
import { settleSubmitted } from './status';

/**
 * At most this many submitted sends are settled by one GET /api/sends: a
 * user has one on its way at a time (plan refuses a second), so this only
 * bounds the RPC calls a list can cost.
 */
export const MAX_SETTLED_PER_LIST = 2;

/** One open send as GET /api/sends lists it, or null once it is settled or past its time. */
export function openSendOf(send: StoredSend, now: number): OpenSendJson | null {
  const { status } = statusOf(send, now);
  if (status !== 'pending' && status !== 'approved' && status !== 'submitted') return null;
  const submitted = status === 'submitted';
  const { prices } = send.rebuild;
  return {
    proposalId: send.id,
    status,
    expiresAt: send.expiresAt.toISOString(),
    facts: { token: send.token, amount: send.amount.toString(), recipient: send.recipient },
    prices: { usdPrices: prices.usdPrices, inrPerUsd: prices.inrPerUsd },
    signature: submitted ? send.transactionSignature : null,
    lastValidBlockHeight: submitted
      ? (send.claimed?.lastValidBlockHeight.toString() ?? null)
      : null,
  };
}

/** Whether any of the user's sends is submitted and not yet final or failed. */
export function inFlight(open: readonly StoredSend[]): boolean {
  return open.some((send) => send.status === 'submitted');
}

/**
 * Settles the user's submitted sends the chain has decided (status.ts), at
 * most MAX_SETTLED_PER_LIST. One that can't be settled now, for whatever
 * reason, is logged and left for a later read: it never takes the list,
 * which was already read, away from the user.
 */
async function settleListed(
  deps: SendServerDeps,
  user: SendUser,
  open: readonly StoredSend[],
): Promise<void> {
  const submitted = open.filter((send) => send.status === 'submitted');
  for (const send of submitted.slice(0, MAX_SETTLED_PER_LIST)) {
    if (send.transactionSignature === null) continue;
    try {
      await settleSubmitted(deps, user.id, send, send.transactionSignature, user.wallet);
    } catch (error) {
      const cause: unknown = error instanceof ChainFault ? error.cause : error;
      deps.log('send.settle_skipped', { step: 'open_sends', error: describeError(cause) });
    }
  }
}

async function openSends(user: SendUser, deps: SendServerDeps): Promise<SendResult<OpenSendsJson>> {
  const open = await deps.store.openSends(user.id);
  const now = deps.clock();
  const sends = open
    .map((send) => openSendOf(send, now))
    .filter((send) => send !== null)
    .slice(0, MAX_OPEN_SENDS);
  await settleListed(deps, user, open);
  return answer({ sends });
}

/**
 * GET /api/sends: the user's sends not yet settled, newest first, so a page
 * that reloaded mid-send, or another tab, shows the send where it is
 * instead of offering a second one. They are listed as read; then each
 * submitted one the chain has decided is settled, with its ledger entry,
 * so a user who closed the app right after approving finds it final or
 * failed at the next read, and can plan again. The browser follows a
 * listed submitted send on its own RPC whatever the server records.
 */
export function listOpenSends(
  user: SendUser,
  deps: SendServerDeps,
): Promise<SendResult<OpenSendsJson>> {
  return guarded(deps.log, 'open_sends', () => openSends(user, deps));
}
