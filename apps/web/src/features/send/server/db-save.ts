import 'server-only';
import {
  createProposal,
  DbError,
  recordIssuedTransaction,
  actionInFlight,
  type Tx,
} from '@voxsol/db';
import {
  askedBy,
  askedIntent,
  withLinkedProposal,
} from '@/features/agent-requests/server/take-request';
import type { AuditWriter } from '@/server/audit-trail';
import type { PlanAnswer, ProposalDraft, SaveOutcome } from './deps';

type SaveRefusal = Extract<SaveOutcome, { ok: false }>['reason'];

/** The database's refusals of a new proposal, as the plan step names them. */
const SAVE_REFUSALS: Readonly<Record<string, SaveRefusal>> = {
  proposal_limit_pending: 'too_many_pending',
  proposal_limit_hourly: 'too_many_this_hour',
  contact_not_found: 'contact_gone',
};

/**
 * The proposal, its intent and simulation entries, and its first issued
 * transaction, inside `tx`, then the plan's answer for it. First, under the
 * user's proposals lock, which a claim takes too, no action of the user's (a
 * send or a swap) may be submitted (`send_in_flight`): the plan read that
 * seconds earlier, and a claim may have landed since. createProposal
 * runs in a savepoint of its own, so its refusal (three pending, ten this
 * hour, the contact removed meanwhile) leaves `tx` usable and is answered
 * as the step's reason; any other failure throws and rolls everything back.
 */
export async function saveProposalIn(
  tx: Tx,
  audit: AuditWriter,
  userId: string,
  draft: ProposalDraft,
  respond: PlanAnswer,
  appPaused = false,
): Promise<SaveOutcome> {
  const height = draft.finalizedHeight === null ? null : draft.finalizedHeight.toString();
  if (await actionInFlight(tx, userId, height)) return { ok: false, reason: 'send_in_flight' };
  const created = await linkedSend(tx, userId, draft, appPaused);
  if (!created.ok) return created;
  const asked = askedIntent(draft.requestId, draft.intent);
  await audit(tx, { kind: 'intent', proposalId: created.id, data: asked });
  const { simulation } = draft;
  const data = { ...simulation, changes: [...simulation.changes] };
  await audit(tx, { kind: 'simulation', proposalId: created.id, data });
  const { issued } = draft;
  await recordIssuedTransaction(tx, userId, created.id, {
    messageHash: issued.messageHash,
    lastValidBlockHeight: issued.lastValidBlockHeight.toString(),
    networkFee: issued.networkFee.toString(),
    accountDeposit: issued.accountDeposit.toString(),
  });
  return { ok: true, response: respond(created.id, created.expiresAt) };
}

/** Claim, create and link. A limit is returned; a gone link throws and rolls back. */
async function linkedSend(
  tx: Tx,
  userId: string,
  draft: ProposalDraft,
  appPaused: boolean,
): Promise<{ ok: false; reason: SaveRefusal } | { ok: true; id: string; expiresAt: Date }> {
  const intent = draft.proposal.intent;
  try {
    const linked = await withLinkedProposal(
      tx,
      userId,
      draft.requestId,
      {
        kind: 'send',
        token: intent.token,
        amount: intent.amount.value,
        unit: intent.amount.unit,
        contactId: draft.proposal.bounds.contactId,
      },
      () => createProposal(tx, userId, askedBy(draft.requestId, draft.proposal)),
      appPaused,
    );
    if (!linked.ok) return linked;
    return { ok: true, id: linked.created.id, expiresAt: linked.created.expiresAt };
  } catch (error) {
    const reason = error instanceof DbError ? SAVE_REFUSALS[error.code] : undefined;
    if (reason === undefined) throw error;
    return { ok: false, reason };
  }
}
