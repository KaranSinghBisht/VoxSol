import 'server-only';
import type { Address } from '@solana/kit';
import type { TokenSymbol } from '@voxsol/intents/tokens';
import type { ObservationRpc } from '@voxsol/solana/observe';
import type { ScreeningVerdict } from '@/features/screening/screen';
import type { ServerLog } from '@/observability/server-log';
import type { PriceSnapshot } from '../amount';
import type { PlanResponseJson, SendStatus } from '../contract';
import type {
  ApprovalAudit,
  IntentAudit,
  NewSendLedgerEntry,
  NewSendProposal,
  SendRebuild,
  SimulationAudit,
} from './records';

/**
 * What the send steps (plan.ts, open-sends.ts, reissue.ts, submit.ts,
 * status.ts, cancel.ts) need from the world, injected by the route lane. Nothing here
 * imports the database client, `fetch` or the environment: each route
 * builds these from @voxsol/db, its RPC and the price sources, and every
 * step is tested with stand-ins.
 *
 * Rules for whoever implements them:
 * - Every store method is scoped to `userId`, our own users.id (never a
 *   Privy DID), and runs its writes in one database transaction, passing
 *   `tx` on, as @voxsol/db's README says.
 * - A method that can't do its job for an expected reason returns that
 *   reason (below). Anything else (the database is down, a timeout) throws;
 *   the step catches it, logs the class name only, and answers
 *   `unavailable` (503).
 * - Nothing here may log an address, a signature or an amount.
 */

/** The signed-in user, as the route read it from the verified token and the users table. */
export interface SendUser {
  /** Our users.id (a UUID), from upsertUser. */
  readonly id: string;
  /** The embedded wallet the server verified (users.wallet), or null while there is none. */
  readonly wallet: Address | null;
  /** True once a first-use statement for the current Terms and Privacy Notice is stored. */
  readonly onboarded: boolean;
}

/** One live contact of the server's own copy of the signed address book. */
export interface ServerContact {
  /** contacts.id, which a send proposal's foreign key names. */
  readonly id: string;
  readonly name: string;
  readonly address: Address;
}

/** getAddressBook: the live contacts and the latest change's number (0 for a book never changed). */
export interface ServerBook {
  readonly change: number;
  readonly contacts: readonly ServerContact[];
}

/**
 * A transaction the server issued for a proposal: @voxsol/db's
 * recordIssuedTransaction and listIssuedTransactions (migration 0011), with
 * amounts as bigints here and decimal strings there. Insert-only; at most
 * 20 per proposal (MAX_ISSUED_PER_PROPOSAL, ISSUED_PER_PROPOSAL_LIMIT);
 * recorded only while the proposal is pending, under its row lock. Submit
 * accepts only a transaction whose message hash is here; status reads the
 * claimed one's height to tell when nothing can land.
 */
export interface IssuedTransaction {
  /** SHA-256 of the exact message bytes, lowercase hex. */
  readonly messageHash: string;
  readonly lastValidBlockHeight: bigint;
  /** Lamports: the base fee plus the priority fee the transaction sets. */
  readonly networkFee: bigint;
  /** Lamports that open the recipient's token account, as simulated; 0n when none. */
  readonly accountDeposit: bigint;
}

/** The issued transaction a submit claimed (the proposal's claimed_message_hash and height). */
export interface ClaimedTransaction {
  readonly messageHash: string;
  readonly lastValidBlockHeight: bigint;
}

/** A send proposal as stored (stored-proposal.ts reads one from @voxsol/db's Proposal). */
export interface StoredSend {
  readonly id: string;
  readonly status: SendStatus;
  readonly token: TokenSymbol;
  /** Base units the user approved. */
  readonly amount: bigint;
  /** proposals.contact_id and the recipient_address the database copied from it. */
  readonly contactId: string;
  readonly recipient: Address;
  readonly maxFeeLamports: bigint;
  readonly rebuild: SendRebuild;
  readonly transactionSignature: string | null;
  readonly failureCode: string | null;
  /** Which issued transaction the submit claimed, once claimed. */
  readonly claimed: ClaimedTransaction | null;
  readonly expiresAt: Date;
}

/** Everything a new proposal writes, in one transaction. */
export interface ProposalDraft {
  /**
   * The finalized height the plan read on the server's RPC, for the
   * in-flight test (an action that can no longer land doesn't block): null
   * when the RPC gave none.
   */
  readonly finalizedHeight: bigint | null;
  /** The ask this plan approves. Absent when the user started the payment. */
  readonly requestId?: string;
  /** @voxsol/db's NewProposal, exactly: pass it to createProposal as it is. */
  readonly proposal: NewSendProposal;
  /** appendAudit({ kind: 'intent', proposalId: <the new ID>, data }) */
  readonly intent: IntentAudit;
  /** appendAudit({ kind: 'simulation', proposalId: <the new ID>, data }) */
  readonly simulation: SimulationAudit;
  /** recordIssuedTransaction(tx, userId, <the new ID>, issued), amounts as decimal strings. */
  readonly issued: IssuedTransaction;
}

/**
 * The plan's answer for a saved proposal, from its new ID and expiry. The
 * store calls it inside the saving transaction, so a route that keeps
 * answers under an idempotency key stores this one with the proposal.
 */
export type PlanAnswer = (id: string, expiresAt: Date) => PlanResponseJson;

export type SaveOutcome =
  | { readonly ok: true; readonly response: PlanResponseJson }
  /**
   * DbError proposal_limit_pending, proposal_limit_hourly, contact_not_found;
   * or a send of the user's submitted since the plan read its open sends.
   */
  | {
      readonly ok: false;
      readonly reason:
        | 'too_many_pending'
        | 'too_many_this_hour'
        | 'contact_gone'
        | 'send_in_flight'
        | 'request_gone'
        | 'request_answered'
        | 'request_expired'
        | 'request_paused'
        | 'request_mismatch';
    };

/** What a winning submit writes, in the same transaction as the claim. */
export interface SubmissionRecord {
  /** The finalized height the submit read, for the claim's in-flight test: null when none. */
  readonly finalizedHeight: bigint | null;
  /** The transaction's signature (the wallet's, base58): markProposalSubmitted's argument. */
  readonly signature: string;
  /** The issued transaction being sent: markProposalSubmitted's `claimedTransaction`. */
  readonly claimed: ClaimedTransaction;
  /** appendAudit({ kind: 'approval', proposalId, data }) */
  readonly approval: ApprovalAudit;
  /** recordLedgerEntry(tx, userId, ledger), status 'submitted'. */
  readonly ledger: NewSendLedgerEntry;
}

export type ClaimOutcome =
  /** This caller won the claim and must send. The approval, signature and ledger rows are written. */
  | { readonly outcome: 'claimed' }
  /** Someone claimed it first: send nothing; report the proposal as it stands. */
  | { readonly outcome: 'already_claimed'; readonly proposal: StoredSend }
  /** DbError proposal_expired: the approval came after the 10 minutes. */
  | { readonly outcome: 'expired' }
  /** DbError invalid_transition: cancelled, expired or failed before a claim. */
  | { readonly outcome: 'not_claimable' }
  /** DbError action_in_flight: another of the user's sends or swaps is submitted and unsettled. */
  | { readonly outcome: 'in_flight' };

export type ReissueOutcome = 'recorded' | 'reissue_limit' | 'not_pending' | 'expired';

export type CancelOutcome =
  | { readonly outcome: 'cancelled' }
  | { readonly outcome: 'not_pending'; readonly status: SendStatus };

/**
 * The database, through @voxsol/db. Every write that serializes on the
 * proposal (claim, cancel, finalize, fail, and recording an issue) runs
 * under that proposal's row lock and by the database's clock, never the
 * caller's: the functions named below do both.
 */
export interface SendStore {
  /** getAddressBook: the live contacts and the latest change number. */
  addressBook(userId: string): Promise<ServerBook>;
  /**
   * In one transaction: actionInFlight (under the user's proposals lock, so
   * a claim since the plan's read refuses it), createProposal(draft.proposal), then appendAudit
   * for the intent and the simulation with the new proposal's ID, then
   * recordIssuedTransaction(draft.issued), then `respond` for the answer.
   * Commit before answering. Maps the DbErrors named in SaveOutcome.
   */
  saveProposal(userId: string, draft: ProposalDraft, respond: PlanAnswer): Promise<SaveOutcome>;
  /** getProposal, read with readStoredSend; null when the user has no such send proposal. */
  findProposal(userId: string, proposalId: string): Promise<StoredSend | null>;
  /**
   * listOpenProposals: the user's proposals that are pending and inside
   * their 10 minutes, approved, or submitted, newest first, each read with
   * readStoredSend (one that isn't a send is left out). Plan refuses while
   * one is submitted; GET /api/sends lists them.
   */
  openSends(userId: string): Promise<readonly StoredSend[]>;
  /** listIssuedTransactions: the proposal's issued transactions, oldest first. */
  issuedTransactions(userId: string, proposalId: string): Promise<readonly IssuedTransaction[]>;
  /**
   * In one transaction, committed before answering:
   * recordIssuedTransaction(issued), then appendAudit({ kind: 'simulation',
   * ... }). Its DbErrors are outcomes: conflict (a 21st, or a repeated
   * hash) is `reissue_limit`, invalid_transition `not_pending`,
   * proposal_expired `expired`. Anything else throws (at repeatable read
   * or above a raced 21st fails to serialize): the step answers 503, and
   * the browser starts again.
   */
  recordReissue(
    userId: string,
    proposalId: string,
    issued: IssuedTransaction,
    simulation: SimulationAudit,
  ): Promise<ReissueOutcome>;
  /**
   * The claim, in one transaction: lock the row (select ... for update);
   * if it is pending, approveProposal (proposal_expired becomes `expired`);
   * then markProposalSubmitted(record.signature, record.claimed), which the
   * database holds to one of this proposal's issued transactions. When that
   * returns `claimed`: appendAudit approval, appendAudit({ kind:
   * 'signature', data: { signature } }) and recordLedgerEntry(record.ledger).
   * Exactly one caller ever gets `claimed`.
   */
  claim(userId: string, proposalId: string, record: SubmissionRecord): Promise<ClaimOutcome>;
  /**
   * In one transaction: markProposalFinalized (from submitted only),
   * markLedgerFinalized(signature, slot), appendAudit({ kind: 'outcome',
   * data: { status: 'finalized', slot, code: null } }).
   */
  finalize(userId: string, proposalId: string, signature: string, slot: bigint): Promise<void>;
  /**
   * In one transaction: markProposalFailed(code) (a send fails only from
   * submitted: the database refuses otherwise), markLedgerFailed(signature),
   * appendAudit outcome { status: 'failed', slot, code }.
   */
  fail(
    userId: string,
    proposalId: string,
    failure: { readonly code: string; readonly signature: string; readonly slot: bigint | null },
  ): Promise<void>;
  /** In one transaction: cancelProposal, then appendAudit outcome { status: 'cancelled' }. */
  cancel(userId: string, proposalId: string): Promise<CancelOutcome>;
}

/** A transaction that landed and was finalized: in which slot, and whether it failed. */
export interface Landed {
  readonly state: 'finalized';
  readonly slot: bigint;
  readonly failed: boolean;
}

/** Where a signature stands on chain (getSignatureStatuses with searchTransactionHistory). */
export type SignatureState =
  /** No node knows it; `contextSlot` is the slot the node answered at. */
  | { readonly state: 'not_found'; readonly contextSlot: bigint }
  /** Processed or confirmed, not yet finalized. */
  | { readonly state: 'pending' }
  | Landed;

/** The finalized chain's tip: its block height, and the slot that height is true at. */
export interface FinalizedPoint {
  readonly height: bigint;
  readonly slot: bigint;
}

/**
 * The server's own Solana RPC (Helius, with its key in a header, never the
 * URL): one provider for every read, never another after an unclear
 * answer. Every method throws on an outage or a malformed answer, with a
 * fixed error class; the steps turn that into `chain_unavailable`.
 */
export interface ServerChain {
  /** getMultipleAccounts and simulateTransaction for the check: createObservationRpc(rpc). */
  readonly observation: ObservationRpc;
  /** getLatestBlockhash at `confirmed`. */
  latestBlockhash(): Promise<{
    readonly blockhash: string;
    readonly lastValidBlockHeight: bigint;
  }>;
  /** The block height at `confirmed` (getEpochInfo): how close a blockhash is to expiring. */
  blockHeight(commitment: 'confirmed'): Promise<bigint>;
  /** getEpochInfo at `finalized`: the finalized block height with its slot, read together. */
  finalizedPoint(): Promise<FinalizedPoint>;
  /**
   * sendTransaction (base64, preflight on at `confirmed`, maxRetries left to
   * the node). `rejected` only when the node refused it in preflight, so it
   * was never forwarded; any doubt (a timeout, a 5xx, a dropped connection)
   * is `unknown`, which status.ts settles from the chain.
   */
  sendTransaction(signedWire: string): Promise<'accepted' | 'rejected' | 'unknown'>;
  /**
   * getSignatureStatuses([signature], { searchTransactionHistory: true }).
   * `finalized` only for a confirmationStatus of `finalized`; processed and
   * confirmed are `pending`.
   */
  signatureStatus(signature: string): Promise<SignatureState>;
  /**
   * getTransaction at `finalized`, from the provider's archive (complete
   * from genesis, as Helius documents it): landed, or absent. For a
   * signature too old for status.ts to trust "not found" from the status
   * read alone.
   */
  archivedTransaction(signature: string): Promise<Landed | { readonly state: 'absent' }>;
}

/** Prices for the cap and for amounts typed in rupees or dollars, and when they were read. */
export interface PricedSnapshot extends PriceSnapshot {
  /** Epoch milliseconds. */
  readonly pricedAt: number;
}

export interface SendServerDeps {
  readonly store: SendStore;
  readonly chain: ServerChain;
  /**
   * Screens addresses with the stored sanctions list (screening/screen.ts):
   * the route kit's `call.screen`, whose rule for sends is `clear_only`.
   * The steps refuse anything but clear, each with its own code.
   */
  readonly screen: (addresses: readonly Address[]) => Promise<ScreeningVerdict>;
  /**
   * Jupiter Price V3 for every registry mint and Frankfurter's USD to INR,
   * through the portfolio's cached sources. A missing price is null, not a
   * throw; a throw counts as no prices at all.
   */
  readonly prices: () => Promise<PricedSnapshot>;
  /** Epoch milliseconds, by the database's clock: a proposal's expiry and the valuation's time. */
  readonly clock: () => number;
  /** Micro-lamports per compute unit for new sends: 0n leaves the priority fee off. */
  readonly computeUnitPrice: bigint;
  /** Fixed codes and class names only (observability/server-log.ts). */
  readonly log: ServerLog;
}
