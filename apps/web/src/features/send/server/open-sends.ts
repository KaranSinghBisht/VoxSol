import 'server-only';
import { MAX_OPEN_SENDS, type OpenSendJson, type OpenSendsJson } from '../contract';
import type { SendServerDeps, SendUser, StoredSend } from './deps';
import { statusOf } from './proposal-status';
import { answer, guarded, type SendResult } from './result';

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

async function openSends(user: SendUser, deps: SendServerDeps): Promise<SendResult<OpenSendsJson>> {
  const now = deps.clock();
  const sends = (await deps.store.openSends(user.id))
    .map((send) => openSendOf(send, now))
    .filter((send) => send !== null)
    .slice(0, MAX_OPEN_SENDS);
  return answer({ sends });
}

/**
 * GET /api/sends: the user's sends not yet settled, newest first, so a page
 * that reloaded mid-send, or another tab, shows the send where it is
 * instead of offering a second one. Reads only: a submitted send is settled
 * by GET /api/sends/{id}, which the browser calls while it follows it.
 */
export function listOpenSends(
  user: SendUser,
  deps: SendServerDeps,
): Promise<SendResult<OpenSendsJson>> {
  return guarded(deps.log, 'open_sends', () => openSends(user, deps));
}
