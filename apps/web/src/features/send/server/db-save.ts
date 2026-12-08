import 'server-only';
import {
  createProposal,
  DbError,
  recordIssuedTransaction,
  actionInFlight,
  type Tx,
} from '@voxsol/db';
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
): Promise<SaveOutcome> {
  const height = draft.finalizedHeight === null ? null : draft.finalizedHeight.toString();
  if (await actionInFlight(tx, userId, height)) return { ok: false, reason: 'send_in_flight' };
  let created: Awaited<ReturnType<typeof createProposal>>;
  try {
    created = await createProposal(tx, userId, draft.proposal);
  } catch (error) {
    const reason = error instanceof DbError ? SAVE_REFUSALS[error.code] : undefined;
    if (reason === undefined) throw error;
    return { ok: false, reason };
  }
  const proposalId = created.id;
  await audit(tx, { kind: 'intent', proposalId, data: draft.intent });
  const { simulation } = draft;
  const data = { ...simulation, changes: [...simulation.changes] };
  await audit(tx, { kind: 'simulation', proposalId, data });
  const { issued } = draft;
  await recordIssuedTransaction(tx, userId, proposalId, {
    messageHash: issued.messageHash,
    lastValidBlockHeight: issued.lastValidBlockHeight.toString(),
    networkFee: issued.networkFee.toString(),
    accountDeposit: issued.accountDeposit.toString(),
  });
  return { ok: true, response: respond(proposalId, created.expiresAt) };
}
