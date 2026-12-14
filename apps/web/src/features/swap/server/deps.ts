import 'server-only';
import type { Address } from '@solana/kit';
import type { TokenSymbol } from '@voxsol/intents/tokens';
import type { LookupTableLoader } from '@voxsol/solana/decode';
import type {
  ClaimExecution,
  ExecuteOutcome,
  ExecuteRequest,
  Order,
  OrderRequest,
} from '@voxsol/solana/jupiter';
import type { TransactionRead, WalletSignature } from '@/features/chain/swap-reads';
import type { ScreeningVerdict } from '@/features/screening/screen';
import type { PriceSnapshot } from '@/features/send/amount';
import type { PricedSnapshot, ServerChain } from '@/features/send/server/deps';
import type { ServerLog } from '@/observability/server-log';
import type { PlanResponseJson, SwapStatus } from '../contract';
import type {
  ApprovalAudit,
  IntentAudit,
  NewSwapProposal,
  SimulationAudit,
  SwapLedgerEntry,
} from './records';

/**
 * What the swap steps need from the world, injected by the routes, so
 * every step is tested with stand-ins (as sends': features/send/server/
 * deps.ts, whose rules hold here too): every store method is scoped to the
 * user and runs its writes in one database transaction with their audit
 * entries; an expected refusal is returned, anything else throws and the
 * step answers `unavailable`; nothing here logs an address, a signature or
 * an amount.
 */

export interface SwapUser {
  readonly id: string;
  readonly wallet: Address | null;
  readonly onboarded: boolean;
}

/** A transaction the server issued for a swap proposal (@voxsol/db, migrations 0011 and 0014). */
export interface IssuedSwap {
  readonly messageHash: string;
  /** The highest block height the transaction can land at, by the server's own bound. */
  readonly lastValidBlockHeight: bigint;
  /**
   * Jupiter's own last valid block height for this order, when the order
   * stated one. Submit uses it. Absent or null keeps the stored bound.
   */
  readonly quoteLastValidBlockHeight?: bigint | null;
  /** Lamports the wallet pays in network fees, as simulated. */
  readonly networkFee: bigint;
  /** Lamports into the wallet's own new token accounts, as simulated. */
  readonly accountDeposit: bigint;
  /** Jupiter's request ID for the order, for /execute. */
  readonly orderRequestId: string;
  /** Jupiter's minimum on this transaction. The approval records the sheet's promise. */
  readonly minOutput: bigint;
}

/** What rebuilds a swap's quote: the prices the cap used (the proposal's `rebuild`). */
export interface SwapRebuild {
  readonly prices: PriceSnapshot;
}

/**
 * How far the search for a swap's transaction has got: its fixed upper
 * slot, the entries inside the window read, and how far the listing past
 * the window's upper end got (newest first; null before it moved past one).
 */
export interface SwapSearchPlace {
  readonly upperSlot: bigint;
  readonly examined: number;
  readonly before: string | null;
}

/** A swap proposal as stored (stored-swap.ts reads one from @voxsol/db's Proposal). */
export interface StoredSwap {
  readonly id: string;
  readonly status: SwapStatus;
  readonly from: TokenSymbol;
  readonly to: TokenSymbol;
  readonly amount: bigint;
  /** The first quote's minimum, as planned. Each issued transaction carries its own. */
  readonly minOutput: bigint;
  readonly maxFeeLamports: bigint;
  readonly rebuild: SwapRebuild;
  /** Once submitted: the wallet's own signature. */
  readonly signature: string | null;
  readonly failureCode: string | null;
  readonly claimed: { readonly messageHash: string; readonly lastValidBlockHeight: bigint } | null;
  readonly createdAt: Date;
  readonly expiresAt: Date;
}

export interface SwapDraft {
  /** The finalized height the plan read, for the in-flight test: null when the RPC gave none. */
  readonly finalizedHeight: bigint | null;
  /** The ask this plan approves. Absent when the user started the swap. */
  readonly requestId?: string;
  readonly proposal: NewSwapProposal;
  readonly intent: IntentAudit;
  readonly simulation: SimulationAudit;
  readonly issued: IssuedSwap;
}

export type PlanAnswer = (id: string, expiresAt: Date) => PlanResponseJson;

export type SaveOutcome =
  | { readonly ok: true; readonly response: PlanResponseJson }
  | {
      readonly ok: false;
      readonly reason:
        | 'too_many_pending'
        | 'too_many_this_hour'
        | 'action_in_flight'
        | 'request_gone'
        | 'request_answered'
        | 'request_expired'
        | 'request_paused'
        | 'request_mismatch';
    };

/** What a winning claim writes in its transaction: the approval and signature entries. */
export interface ClaimRecord {
  /** The finalized height the submit read, for the in-flight test: null when the RPC gave none. */
  readonly finalizedHeight: bigint | null;
  /** The wallet's signature: markProposalSubmitted's argument. */
  readonly signature: string;
  readonly claimed: { readonly messageHash: string; readonly lastValidBlockHeight: bigint };
  readonly approval: ApprovalAudit;
}

export type ClaimOutcome =
  | { readonly outcome: 'claimed' }
  | { readonly outcome: 'already_claimed'; readonly proposal: StoredSwap }
  | { readonly outcome: 'expired' }
  | { readonly outcome: 'not_claimable' }
  | { readonly outcome: 'in_flight' };

export type RequoteOutcome = 'recorded' | 'reissue_limit' | 'not_pending' | 'expired';

export type CancelOutcome =
  | { readonly outcome: 'cancelled' }
  | { readonly outcome: 'not_pending'; readonly status: SwapStatus };

/** How a submitted swap ended, with what the ledger records. */
export type SwapSettlement =
  | { readonly status: 'finalized'; readonly slot: bigint; readonly ledger: SwapLedgerEntry }
  | {
      readonly status: 'failed';
      readonly code: 'transaction_failed' | 'expired_unlanded';
      readonly slot: bigint | null;
      readonly ledger: SwapLedgerEntry;
    };

export interface SwapStore {
  /** In one transaction: actionInFlight under the user's lock, createProposal, intent and simulation entries, the issued row, then `respond`. */
  saveProposal(userId: string, draft: SwapDraft, respond: PlanAnswer): Promise<SaveOutcome>;
  findProposal(userId: string, proposalId: string): Promise<StoredSwap | null>;
  /** listOpenProposals, swaps only, newest first. */
  openSwaps(userId: string): Promise<readonly StoredSwap[]>;
  /**
   * Whether any action of the user's (a send or a swap) is submitted and can
   * still land: one whose claimed transaction's last valid height is below
   * `finalizedHeight` can't, and doesn't count (null counts every one).
   */
  actionInFlight(userId: string, finalizedHeight: bigint | null): Promise<boolean>;
  /** Where the search for a swap someone else paid for has got to (migration 0014), or null. */
  searchOf(userId: string, proposalId: string): Promise<SwapSearchPlace | null>;
  /** Records the search's place: its upper slot once, then only forward. */
  saveSearch(userId: string, proposalId: string, place: SwapSearchPlace): Promise<void>;
  issuedTransactions(userId: string, proposalId: string): Promise<readonly IssuedSwap[]>;
  /** recordIssuedTransaction and its simulation entry, in one transaction. */
  recordRequote(
    userId: string,
    proposalId: string,
    issued: IssuedSwap,
    simulation: SimulationAudit,
  ): Promise<RequoteOutcome>;
  /** claimProposal and the approval and signature entries, in one transaction. */
  claim(userId: string, proposalId: string, record: ClaimRecord): Promise<ClaimOutcome>;
  /**
   * In one transaction under the proposal's row lock, only from submitted:
   * the proposal's outcome, the ledger entry (written once, here) and the
   * outcome audit entry.
   */
  settle(userId: string, proposalId: string, settlement: SwapSettlement): Promise<void>;
  cancel(userId: string, proposalId: string): Promise<CancelOutcome>;
}

/**
 * The server's RPC for swaps: the send's (one provider, Helius), its lookup
 * table loader for the check, and the two reads that find a transaction by
 * the wallet's signature when someone else paid its fee.
 */
export interface SwapChain extends ServerChain {
  readonly loadLookupTables: LookupTableLoader;
  /**
   * getSignaturesForAddress(wallet) at `finalized`, newest first, before
   * `before` when given, from a node at least at `minContextSlot`.
   */
  walletSignatures(
    wallet: string,
    page: { readonly before: string | null; readonly minContextSlot: bigint },
  ): Promise<readonly WalletSignature[]>;
  /** getTransaction at `finalized`, base64: the transaction and its meta, or null. */
  /** At most version 1 (strangers' transactions may be); another version than issued is never ours. */
  finalizedTransaction(signature: string): Promise<TransactionRead>;
}

/** Jupiter's Swap API (@voxsol/solana/jupiter), server side, with the key. */
export interface SwapJupiter {
  order(request: OrderRequest): Promise<Order>;
  execute(request: ExecuteRequest): Promise<ExecuteOutcome>;
}

export type { ClaimExecution };

export interface SwapServerDeps {
  readonly store: SwapStore;
  readonly chain: SwapChain;
  readonly jupiter: SwapJupiter;
  /** The route kit's screening, rule `clear_only`. */
  readonly screen: (addresses: readonly Address[]) => Promise<ScreeningVerdict>;
  readonly prices: () => Promise<PricedSnapshot>;
  /** Epoch milliseconds by the database's clock, read once per request. */
  readonly clock: () => number;
  /** Faults the steps handle themselves. */
  readonly log: ServerLog;
  /** Lines about things that went right, such as a swap Jupiter says landed. */
  readonly info: ServerLog;
}
