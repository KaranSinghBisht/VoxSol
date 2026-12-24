import 'server-only';
import { describeError } from '@/observability/error-detail';
import { MAX_OPEN_SENDS, type OpenSendJson, type OpenSendsJson } from '../contract';
import type { SendServerDeps, SendUser, StoredSend } from './deps';
import { statusOf } from './proposal-status';
import { answer, ChainFault, guarded, type SendResult } from './result';
import { settleSubmitted, type SettleDeps } from './status';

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
function inFlight(open: readonly StoredSend[]): boolean {
  return open.some((send) => send.status === 'submitted');
}

/**
 * Settles the user's submitted sends the chain has decided (status.ts), at
 * most MAX_SETTLED_PER_LIST. One that can't be settled now, for whatever
 * reason, is logged and left for a later read: it never takes the list,
 * which was already read, away from the user.
 */
async function settleListed(
  deps: SettleDeps,
  user: Pick<SendUser, 'id' | 'wallet'>,
  open: readonly StoredSend[],
  step: 'open_sends' | 'send_plan' | 'agent_status',
): Promise<void> {
  const submitted = open.filter((send) => send.status === 'submitted');
  for (const send of submitted.slice(0, MAX_SETTLED_PER_LIST)) {
    if (send.transactionSignature === null) continue;
    try {
      await settleSubmitted(deps, user.id, send, send.transactionSignature, user.wallet);
    } catch (error) {
      const cause: unknown = error instanceof ChainFault ? error.cause : error;
      deps.log('send.settle_skipped', { step, error: describeError(cause) });
    }
  }
}

/**
 * Whether one of the user's sends is still on its way, for the plan of the
 * next. A page asks for a send's status once its own reading of the chain
 * is conclusive, and nothing follows if that one request is lost. So one the
 * chain has already decided is settled here first: otherwise "sent, and
 * final" on the screen would be answered with "still on its way" until the
 * person leaves Send and comes back.
 */
export async function stillInFlight(deps: SendServerDeps, user: SendUser): Promise<boolean> {
  const open = await deps.store.openSends(user.id);
  if (!inFlight(open)) return false;
  await settleListed(deps, user, open, 'send_plan');
  return inFlight(await deps.store.openSends(user.id));
}

/**
 * The same for someone who isn't on the page: they closed it right after
 * approving, and a connected app asks where the payment stands.
 */
export async function settleOpenSends(
  deps: SettleDeps,
  user: Pick<SendUser, 'id' | 'wallet'>,
): Promise<void> {
  await settleListed(deps, user, await deps.store.openSends(user.id), 'agent_status');
}

async function openSends(user: SendUser, deps: SendServerDeps): Promise<SendResult<OpenSendsJson>> {
  const open = await deps.store.openSends(user.id);
  const now = deps.clock();
  const sends = open
    .map((send) => openSendOf(send, now))
    .filter((send) => send !== null)
    .slice(0, MAX_OPEN_SENDS);
  await settleListed(deps, user, open, 'open_sends');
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
