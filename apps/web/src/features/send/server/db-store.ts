import 'server-only';
import { isAddress } from '@solana/kit';
import {
  cancelProposal,
  claimProposal,
  DbError,
  getAddressBook,
  getProposal,
  listIssuedTransactions,
  listOpenProposals,
  lockProposal,
  markLedgerFailed,
  markLedgerFinalized,
  markProposalFailed,
  markProposalFinalized,
  recordIssuedTransaction,
  recordLedgerEntry,
  transaction,
  type Db,
  type IssuedTransaction as StoredIssued,
  type Tx,
} from '@voxsol/db';
import type { AuditWriter } from '@/server/audit-trail';
import type {
  CancelOutcome,
  ClaimOutcome,
  IssuedTransaction,
  ReissueOutcome,
  SaveOutcome,
  SendStore,
  ServerBook,
  StoredSend,
} from './deps';
import { saveProposalIn } from './db-save';
import { readStoredSend } from './stored-proposal';

/**
 * Runs the plan's save in one transaction and returns what it came to. A
 * route that keeps answers under an idempotency key passes the kit's
 * transaction, so the answer is stored with the proposal; a refusal rolls
 * it back.
 */
export type SaveRunner = (work: (tx: Tx) => Promise<SaveOutcome>) => Promise<SaveOutcome>;

export interface StoreContext {
  readonly db: Db;
  /** Appends to this user's audit chain inside a transaction (the kit's `call.audit`). */
  readonly audit: AuditWriter;
  /** Defaults to a transaction of its own. */
  readonly runSave?: SaveRunner;
  /** The operator's pause. A paused link is refused and the ask is left waiting. */
  readonly appPaused?: boolean;
}

function issuedOf(row: StoredIssued): IssuedTransaction {
  return {
    messageHash: row.messageHash,
    lastValidBlockHeight: BigInt(row.lastValidBlockHeight),
    networkFee: BigInt(row.networkFee),
    accountDeposit: BigInt(row.accountDeposit),
  };
}

async function bookOf(db: Db, userId: string): Promise<ServerBook> {
  const book = await getAddressBook(db, userId);
  return {
    change: book.latest?.changeNumber ?? 0,
    contacts: book.contacts.flatMap(({ id, name, address }) =>
      isAddress(address) ? [{ id, name, address }] : [],
    ),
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

const REISSUE_REFUSALS = {
  conflict: 'reissue_limit',
  invalid_transition: 'not_pending',
  proposal_expired: 'expired',
} as const satisfies Record<string, ReissueOutcome>;

const CLAIM_REFUSALS = {
  proposal_expired: 'expired',
  invalid_transition: 'not_claimable',
  action_in_flight: 'in_flight',
} as const;

/** The claim and everything it records, in one transaction (deps.ts, SendStore.claim). */
async function claimIn(
  tx: Tx,
  audit: AuditWriter,
  userId: string,
  proposalId: string,
  record: Parameters<SendStore['claim']>[2],
): Promise<ClaimOutcome> {
  const claimed = {
    messageHash: record.claimed.messageHash,
    lastValidBlockHeight: record.claimed.lastValidBlockHeight.toString(),
  };
  const height = record.finalizedHeight === null ? null : record.finalizedHeight.toString();
  const claim = await claimProposal(tx, userId, proposalId, record.signature, claimed, height);
  if (claim.outcome === 'already_claimed') {
    const proposal = readStoredSend(claim.proposal);
    if (proposal === null) throw new DbError('invalid_input');
    return { outcome: 'already_claimed', proposal };
  }
  await audit(tx, { kind: 'approval', proposalId, data: record.approval });
  await audit(tx, { kind: 'signature', proposalId, data: { signature: record.signature } });
  // The core's rows are read-only; the database's schema takes plain arrays.
  await recordLedgerEntry(tx, userId, {
    ...record.ledger,
    movements: [...record.ledger.movements],
  });
  return { outcome: 'claimed' };
}

/**
 * A submitted send's outcome, its ledger entry's and its audit entry, in
 * one transaction under the proposal's row lock: only from submitted, so
 * of two settlers the second finds it settled and writes nothing, and the
 * ledger moves exactly once.
 */
async function settleIn(
  tx: Tx,
  audit: AuditWriter,
  userId: string,
  proposalId: string,
  outcome: Settled,
): Promise<void> {
  const locked = await lockProposal(tx, userId, proposalId);
  if (locked?.status !== 'submitted') return;
  const slot = outcome.slot === null ? null : outcome.slot.toString();
  if (outcome.status === 'finalized' && slot !== null) {
    await markProposalFinalized(tx, userId, proposalId);
    await markLedgerFinalized(tx, userId, outcome.signature, slot);
    await audit(tx, {
      kind: 'outcome',
      proposalId,
      data: { status: 'finalized', slot, code: null },
    });
    return;
  }
  const code = outcome.status === 'failed' ? outcome.code : 'other';
  await markProposalFailed(tx, userId, proposalId, code);
  // A transaction that landed paid its fee in that slot; one that never landed paid nothing.
  await markLedgerFailed(tx, userId, outcome.signature, slot);
  await audit(tx, { kind: 'outcome', proposalId, data: { status: 'failed', slot, code } });
}

/** How a submitted send ended, as finalize and fail pass it on. */
type Settled =
  | { readonly status: 'finalized'; readonly signature: string; readonly slot: bigint }
  | {
      readonly status: 'failed';
      readonly code: string;
      readonly signature: string;
      readonly slot: bigint | null;
    };

async function cancelIn(
  tx: Tx,
  audit: AuditWriter,
  userId: string,
  proposalId: string,
): Promise<CancelOutcome> {
  const locked = await lockProposal(tx, userId, proposalId);
  if (locked === null) throw new DbError('proposal_not_found');
  if (locked.status !== 'pending') return { outcome: 'not_pending', status: locked.status };
  await cancelProposal(tx, userId, proposalId);
  const data = { status: 'cancelled', slot: null, code: null } as const;
  await audit(tx, { kind: 'outcome', proposalId, data });
  return { outcome: 'cancelled' };
}

/**
 * The send steps' store over @voxsol/db (deps.ts, SendStore). Every write
 * runs in one transaction with its audit entry; claim, cancel, finalize
 * and fail take the proposal's row lock first, and every time is the
 * database's own.
 */
export function dbSendStore(context: StoreContext): SendStore {
  const { db, audit } = context;
  const runSave: SaveRunner = context.runSave ?? ((work) => transaction(db, work));
  const toSend = (rows: readonly Parameters<typeof readStoredSend>[0][]): StoredSend[] =>
    rows.flatMap((row) => readStoredSend(row) ?? []);
  return {
    addressBook: (userId) => bookOf(db, userId),
    saveProposal: (userId, draft, respond) =>
      runSave((tx) =>
        saveProposalIn(tx, audit, userId, draft, respond, context.appPaused ?? false),
      ),
    findProposal: async (userId, proposalId) => {
      const row = await getProposal(db, userId, proposalId);
      return row === null ? null : readStoredSend(row);
    },
    openSends: async (userId) => toSend(await listOpenProposals(db, userId)),
    issuedTransactions: async (userId, proposalId) =>
      (await listIssuedTransactions(db, userId, proposalId)).map(issuedOf),
    recordReissue: (userId, proposalId, issued, simulation) =>
      transaction(db, async (tx) => {
        await recordIssuedTransaction(tx, userId, proposalId, {
          messageHash: issued.messageHash,
          lastValidBlockHeight: issued.lastValidBlockHeight.toString(),
          networkFee: issued.networkFee.toString(),
          accountDeposit: issued.accountDeposit.toString(),
        });
        const data = { ...simulation, changes: [...simulation.changes] };
        await audit(tx, { kind: 'simulation', proposalId, data });
        return 'recorded' as const;
      }).catch((error: unknown) => expected(error, REISSUE_REFUSALS)),
    claim: (userId, proposalId, record) =>
      transaction(db, (tx) => claimIn(tx, audit, userId, proposalId, record)).catch(
        (error: unknown) => ({ outcome: expected(error, CLAIM_REFUSALS) }),
      ),
    finalize: (userId, proposalId, signature, slot) =>
      transaction(db, (tx) =>
        settleIn(tx, audit, userId, proposalId, { status: 'finalized', signature, slot }),
      ),
    fail: (userId, proposalId, failure) =>
      transaction(db, (tx) =>
        settleIn(tx, audit, userId, proposalId, { status: 'failed', ...failure }),
      ),
    cancel: (userId, proposalId) =>
      transaction(db, (tx) => cancelIn(tx, audit, userId, proposalId)),
  };
}
