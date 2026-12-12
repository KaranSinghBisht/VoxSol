import 'server-only';
import {
  actionInFlight,
  cancelProposal,
  claimProposal,
  createProposal,
  DbError,
  getProposal,
  getSwapSearch,
  listIssuedTransactions,
  listOpenProposals,
  simulationQuoteHeights,
  lockProposal,
  markProposalFailed,
  markProposalFinalized,
  recordIssuedTransaction,
  recordLedgerEntry,
  saveSwapSearch,
  transaction,
  type Db,
  type IssuedTransaction as StoredIssued,
  type Tx,
} from '@voxsol/db';
import {
  askedBy,
  askedIntent,
  withLinkedProposal,
} from '@/features/agent-requests/server/take-request';
import type { AuditWriter } from '@/server/audit-trail';
import type {
  CancelOutcome,
  ClaimOutcome,
  ClaimRecord,
  IssuedSwap,
  PlanAnswer,
  RequoteOutcome,
  SaveOutcome,
  StoredSwap,
  SwapDraft,
  SwapSettlement,
  SwapStore,
} from './deps';
import type { SimulationAudit } from './records';
import { readStoredSwap } from './stored-swap';

export type SaveRunner = (work: (tx: Tx) => Promise<SaveOutcome>) => Promise<SaveOutcome>;

export interface StoreContext {
  readonly db: Db;
  readonly audit: AuditWriter;
  readonly runSave?: SaveRunner;
  /** The operator's pause. A paused link is refused and the ask is left waiting. */
  readonly appPaused?: boolean;
}

function issuedOf(row: StoredIssued, quote: string | undefined): IssuedSwap | null {
  if (row.orderRequestId === null || row.minOutputAmount === null) return null;
  return {
    messageHash: row.messageHash,
    lastValidBlockHeight: BigInt(row.lastValidBlockHeight),
    networkFee: BigInt(row.networkFee),
    accountDeposit: BigInt(row.accountDeposit),
    orderRequestId: row.orderRequestId,
    minOutput: BigInt(row.minOutputAmount),
    quoteLastValidBlockHeight: quote === undefined ? null : BigInt(quote),
  };
}

/** The simulation entry, plus Jupiter's height when this order stated one. */
function simulationData(simulation: SimulationAudit, issued: IssuedSwap) {
  const changes = [...simulation.changes];
  const quote = issued.quoteLastValidBlockHeight;
  if (quote === undefined || quote === null) return { ...simulation, changes };
  return { ...simulation, changes, quoteLastValidBlockHeight: quote.toString() };
}

function issuedRow(issued: IssuedSwap) {
  return {
    messageHash: issued.messageHash,
    lastValidBlockHeight: issued.lastValidBlockHeight.toString(),
    networkFee: issued.networkFee.toString(),
    accountDeposit: issued.accountDeposit.toString(),
    orderRequestId: issued.orderRequestId,
    minOutputAmount: issued.minOutput.toString(),
  };
}

/** A DbError's code when it is one of `codes`, else rethrows. */
function expected<C extends string>(error: unknown, codes: Readonly<Record<string, C>>): C {
  if (error instanceof DbError && Object.hasOwn(codes, error.code)) {
    const mapped = codes[error.code];
    if (mapped !== undefined) return mapped;
  }
  throw error;
}

const SAVE_REFUSALS = {
  proposal_limit_pending: 'too_many_pending',
  proposal_limit_hourly: 'too_many_this_hour',
} as const;

const REQUOTE_REFUSALS = {
  conflict: 'reissue_limit',
  invalid_transition: 'not_pending',
  proposal_expired: 'expired',
} as const satisfies Record<string, RequoteOutcome>;

const CLAIM_REFUSALS = {
  proposal_expired: 'expired',
  invalid_transition: 'not_claimable',
  action_in_flight: 'in_flight',
} as const;

/**
 * The proposal, its entries and its first issued transaction inside `tx`,
 * after actionInFlight under the user's proposals lock (one action in
 * flight per user). createProposal's refusals leave `tx` usable. A link
 * that is already gone throws and rolls the proposal back with it.
 */
async function saveIn(
  tx: Tx,
  audit: AuditWriter,
  userId: string,
  draft: SwapDraft,
  respond: PlanAnswer,
  appPaused: boolean,
): Promise<SaveOutcome> {
  const height = draft.finalizedHeight === null ? null : draft.finalizedHeight.toString();
  if (await actionInFlight(tx, userId, height)) return { ok: false, reason: 'action_in_flight' };
  const intent = draft.proposal.intent;
  let created: Awaited<ReturnType<typeof createProposal>>;
  try {
    const linked = await withLinkedProposal(
      tx,
      userId,
      draft.requestId,
      {
        kind: 'swap',
        from: intent.from,
        to: intent.to,
        amount: intent.amount.value,
        unit: intent.amount.unit,
      },
      () => createProposal(tx, userId, askedBy(draft.requestId, draft.proposal)),
      appPaused,
    );
    if (!linked.ok) return linked;
    created = linked.created;
  } catch (error) {
    return { ok: false, reason: expected(error, SAVE_REFUSALS) };
  }
  const proposalId = created.id;
  await audit(tx, { kind: 'intent', proposalId, data: askedIntent(draft.requestId, draft.intent) });
  const data = simulationData(draft.simulation, draft.issued);
  await audit(tx, { kind: 'simulation', proposalId, data });
  await recordIssuedTransaction(tx, userId, proposalId, issuedRow(draft.issued));
  return { ok: true, response: respond(proposalId, created.expiresAt) };
}

async function claimIn(
  tx: Tx,
  audit: AuditWriter,
  ids: { userId: string; proposalId: string },
  record: ClaimRecord,
): Promise<ClaimOutcome> {
  const { userId, proposalId } = ids;
  const claimed = {
    messageHash: record.claimed.messageHash,
    lastValidBlockHeight: record.claimed.lastValidBlockHeight.toString(),
  };
  const height = record.finalizedHeight === null ? null : record.finalizedHeight.toString();
  const claim = await claimProposal(tx, userId, proposalId, record.signature, claimed, height);
  if (claim.outcome === 'already_claimed') {
    const proposal = readStoredSwap(claim.proposal);
    if (proposal === null) throw new DbError('invalid_input');
    return { outcome: 'already_claimed', proposal };
  }
  await audit(tx, { kind: 'approval', proposalId, data: record.approval });
  await audit(tx, { kind: 'signature', proposalId, data: { signature: record.signature } });
  return { outcome: 'claimed' };
}

/** The outcome, the ledger entry (its only write) and the audit entry, only from submitted. */
async function settleIn(
  tx: Tx,
  audit: AuditWriter,
  ids: { userId: string; proposalId: string },
  settlement: SwapSettlement,
): Promise<void> {
  const { userId, proposalId } = ids;
  const locked = await lockProposal(tx, userId, proposalId);
  if (locked?.status !== 'submitted') return;
  const slot = settlement.slot === null ? null : settlement.slot.toString();
  const { ledger } = settlement;
  await recordLedgerEntry(tx, userId, { ...ledger, movements: [...ledger.movements] });
  if (settlement.status === 'finalized') {
    await markProposalFinalized(tx, userId, proposalId);
    await audit(tx, {
      kind: 'outcome',
      proposalId,
      data: { status: 'finalized', slot, code: null },
    });
    return;
  }
  const code = settlement.code;
  await markProposalFailed(tx, userId, proposalId, code);
  await audit(tx, { kind: 'outcome', proposalId, data: { status: 'failed', slot, code } });
}

async function cancelIn(tx: Tx, audit: AuditWriter, userId: string, proposalId: string) {
  const locked = await lockProposal(tx, userId, proposalId);
  if (locked === null) throw new DbError('proposal_not_found');
  if (locked.status !== 'pending') {
    return { outcome: 'not_pending', status: locked.status } as CancelOutcome;
  }
  await cancelProposal(tx, userId, proposalId);
  const data = { status: 'cancelled', slot: null, code: null } as const;
  await audit(tx, { kind: 'outcome', proposalId, data });
  return { outcome: 'cancelled' } as CancelOutcome;
}

/** Where the search for a swap whose fee someone else paid has got to (migration 0014). */
function searchStore(db: Db): Pick<SwapStore, 'searchOf' | 'saveSearch'> {
  return {
    searchOf: async (userId, proposalId) => {
      const found = await getSwapSearch(db, userId, proposalId);
      return found === null
        ? null
        : { upperSlot: BigInt(found.upperSlot), examined: found.examined, before: found.before };
    },
    saveSearch: (userId, proposalId, place) =>
      saveSwapSearch(db, userId, proposalId, {
        upperSlot: place.upperSlot.toString(),
        examined: place.examined,
        before: place.before,
      }),
  };
}

/**
 * The swap steps' store over @voxsol/db (deps.ts, SwapStore). Every write
 * runs in one transaction with its audit entry; claim, settle and cancel
 * take the proposal's row lock, and every time is the database's own.
 */
export function dbSwapStore(context: StoreContext): SwapStore {
  const { db, audit } = context;
  const runSave: SaveRunner = context.runSave ?? ((work) => transaction(db, work));
  const toSwaps = (rows: readonly Parameters<typeof readStoredSwap>[0][]): StoredSwap[] =>
    rows.flatMap((row) => readStoredSwap(row) ?? []);
  return {
    saveProposal: (userId, draft, respond) =>
      runSave((tx) => saveIn(tx, audit, userId, draft, respond, context.appPaused ?? false)),
    findProposal: async (userId, proposalId) => {
      const row = await getProposal(db, userId, proposalId);
      return row === null ? null : readStoredSwap(row);
    },
    openSwaps: async (userId) => toSwaps(await listOpenProposals(db, userId)),
    actionInFlight: async (userId, height) =>
      (await listOpenProposals(db, userId)).some((row) => {
        if (row.status !== 'submitted') return false;
        const claimed = row.claimedTransaction;
        return (
          height === null || claimed === null || BigInt(claimed.lastValidBlockHeight) >= height
        );
      }),
    ...searchStore(db),
    issuedTransactions: async (userId, proposalId) => {
      const rows = await listIssuedTransactions(db, userId, proposalId);
      const quotes = await simulationQuoteHeights(db, userId, proposalId);
      return rows.flatMap((row) => issuedOf(row, quotes.get(row.messageHash)) ?? []);
    },
    recordRequote: (userId, proposalId, issued, simulation) =>
      transaction(db, async (tx) => {
        await recordIssuedTransaction(tx, userId, proposalId, issuedRow(issued));
        const data = simulationData(simulation, issued);
        await audit(tx, { kind: 'simulation', proposalId, data });
        return 'recorded' as const;
      }).catch((error: unknown) => expected(error, REQUOTE_REFUSALS)),
    claim: (userId, proposalId, record) =>
      transaction(db, (tx) => claimIn(tx, audit, { userId, proposalId }, record)).catch(
        (error: unknown) => ({ outcome: expected(error, CLAIM_REFUSALS) }),
      ),
    settle: (userId, proposalId, settlement) =>
      transaction(db, (tx) => settleIn(tx, audit, { userId, proposalId }, settlement)),
    cancel: (userId, proposalId) =>
      transaction(db, (tx) => cancelIn(tx, audit, userId, proposalId)),
  };
}
