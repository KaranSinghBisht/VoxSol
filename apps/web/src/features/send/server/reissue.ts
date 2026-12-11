import 'server-only';
import type { Address } from '@solana/kit';
import type { ReissueResponseJson } from '../contract';
import { recipientTokenAccountOf } from './accounts';
import type { SendServerDeps, SendUser, StoredSend } from './deps';
import { walletFor } from './plan-steps';
import { prepareTransaction } from './prepare';
import { notOpen } from './proposal-status';
import { simulationAudit } from './records';
import { answer, guarded, refuse, type SendResult } from './result';
import { screenSend } from './screen-send';

/**
 * How many transactions one proposal may be issued: the first and the
 * fresh ones after it. The browser asks for one after 40 seconds on the
 * sheet, so 10 minutes need at most 15, and one more for each passkey that
 * took its time.
 */
export const MAX_ISSUED_PER_PROPOSAL = 20;

/** The proposal's contact must still be in the book, at the same address. */
async function contactStillThere(
  deps: SendServerDeps,
  userId: string,
  proposal: StoredSend,
): Promise<boolean> {
  const book = await deps.store.addressBook(userId);
  const contact = book.contacts.find((each) => each.id === proposal.contactId);
  return contact?.address === proposal.recipient;
}

async function screenAgain(
  deps: SendServerDeps,
  wallet: Address,
  proposal: StoredSend,
): Promise<ReturnType<typeof screenSend>> {
  const theirs = await recipientTokenAccountOf(proposal.recipient, proposal.token);
  return screenSend(
    deps,
    wallet,
    theirs === null ? [proposal.recipient] : [proposal.recipient, theirs],
  );
}

async function reissue(
  user: SendUser,
  proposalId: string,
  deps: SendServerDeps,
): Promise<SendResult<ReissueResponseJson>> {
  const owner = walletFor(user, null);
  if (!owner.ok) return refuse(owner.error);
  const proposal = await deps.store.findProposal(user.id, proposalId);
  if (proposal === null) return refuse('proposal_not_found');
  const closed = notOpen(proposal, deps.clock());
  if (closed !== null) return refuse(closed);
  const issued = await deps.store.issuedTransactions(user.id, proposalId);
  if (issued.length >= MAX_ISSUED_PER_PROPOSAL) return refuse('reissue_limit');
  if (!(await contactStillThere(deps, user.id, proposal))) return refuse('contact_changed');
  const screened = await screenAgain(deps, owner.wallet, proposal);
  if (screened !== null) return refuse(screened);
  const { recipient, token, amount, rebuild } = proposal;
  const spec = { wallet: owner.wallet, recipient, token, amount };
  const simulated = await prepareTransaction(deps, {
    ...spec,
    computeUnitPrice: rebuild.computeUnitPrice,
  });
  if (!simulated.ok) return { ok: false, body: simulated.body };
  const { issued: record, observed, wire, lastValidBlockHeight, facts } = simulated.value;
  const audit = simulationAudit(observed, record.messageHash);
  const recorded = await deps.store.recordReissue(user.id, proposalId, record, audit);
  if (recorded !== 'recorded') return refuse(recorded);
  return answer({
    transaction: wire,
    lastValidBlockHeight: lastValidBlockHeight.toString(),
    facts,
  });
}

/**
 * POST /api/sends/{id}/transaction: the same send on a fresh blockhash,
 * for a user who took longer than a blockhash lives. Only while the
 * proposal is pending and inside its 10 minutes, and only for the contact
 * it was planned for, still at the same address. The wallet and recipient
 * are screened again; the amount, token and recipient are the proposal's
 * own, never the request's (it has no body); the transaction is built,
 * simulated and checked from scratch, and recorded as issued. The browser
 * checks it again from scratch too, and asks for a new approval when what
 * it would show differs.
 */
export function reissueSend(
  user: SendUser,
  proposalId: string,
  deps: SendServerDeps,
): Promise<SendResult<ReissueResponseJson>> {
  return guarded(deps.log, 'reissue', () => reissue(user, proposalId, deps));
}
