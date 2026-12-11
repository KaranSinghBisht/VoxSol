import type { Language } from '@voxsol/spoken-preview';
import type { CheckedTransaction, RefusalReason, SwapApproval } from '@voxsol/solana/verify';
import type { OracleAges, OracleRefusal } from '@/features/chain/sol-usd-oracle';
import type { PriceSnapshot } from '@/features/send/amount';
import type { SigningFailure } from '@/features/signing/signing-failure';
import type { ApprovalRefusal, SwapChoice } from './approval';
import type { SwapErrorBody, SwapFacts } from './contract';
import type { SwapPreview } from './swap-preview';

/** How long a checked quote is offered before a fresh one is fetched, at most (see freshUntil). */
export const FRESH_FOR_MS = 40_000;
/** PLAN.md section 3: sign only with at least 15 seconds left on the quote. */
export const SIGNING_MARGIN_MS = 15_000;
/** How old a quote may be when the passkey has been given and still be the one signed (send-state.ts). */
export const SIGN_WITHIN_MS = 10_000;
/**
 * How old a quote's signature may be when it comes back and still be posted:
 * Jupiter's transactions have lived as little as 22 seconds from the quote.
 */
export const POST_WITHIN_MS = 18_000;
export const POLL_INTERVAL_MS = 2_000;
export const MAX_POLLS = 90;
export const SUBMIT_TIMEOUT_MS = 15_000;
export const CHANGED_HOLD_MS = 1_000;

/** Why nothing was signed. Each has fixed words (swap-words.ts). */
export type SwapRefusal =
  | { readonly kind: 'server'; readonly error: SwapErrorBody }
  | { readonly kind: 'check'; readonly reason: RefusalReason }
  | { readonly kind: 'approval'; readonly refusal: ApprovalRefusal }
  | { readonly kind: 'oracle'; readonly reason: OracleRefusal; readonly ages?: OracleAges }
  | { readonly kind: 'signing'; readonly failure: SigningFailure }
  | { readonly kind: 'preview' }
  | { readonly kind: 'signed_out' }
  | { readonly kind: 'unreachable'; readonly rateLimited: boolean };

/** A swap this browser checked and can offer for approval. */
export interface PreparedSwap {
  readonly proposalId: string;
  readonly choice: SwapChoice;
  /** Built here (approval.ts): what the check passed and the passkey approves. */
  readonly approval: SwapApproval;
  readonly checked: CheckedTransaction;
  /** The server's figures for the sheet (the fee rate, venues): compared and bounded, never trusted. */
  readonly facts: SwapFacts;
  /** Read from the transaction itself: the wallet pays its network fee, so its signature is its ID. */
  readonly walletPays: boolean;
  /** How far the minimum sits below the oracle's rate, in bps: shown when over 1%; null with no reading. */
  readonly oracleGapBps: bigint | null;
  /** The slot the check simulated at: the swap can only land after it (the search's lower end). */
  readonly checkedSlot: bigint;
  readonly preview: SwapPreview;
  readonly language: Language;
  readonly prices: PriceSnapshot;
  /** The highest block height it can land at, by this browser's own RPC. */
  readonly lifeBound: bigint;
  readonly expiresAt: number;
  /** When it is replaced by a fresh quote: 40 seconds, or 15 before an RFQ quote runs out. */
  readonly freshUntil: number;
  /** Until when this quote itself may be signed: SIGN_WITHIN_MS, and never past freshUntil. */
  readonly signableUntil: number;
  /** Until when its signature may be posted (POST_WITHIN_MS); after it, it is dropped unposted. */
  readonly postableUntil: number;
}

export type ConfirmView = 'sending' | 'submitted' | 'unknown' | 'server_final';

/** A signed swap being followed until this browser's own RPC decides it. */
export interface Following {
  readonly signedWire: string | null;
  /** The wallet's own signature. */
  readonly signature: string;
  /** The transaction's ID when the server named one: a lead, never proof. */
  readonly hint: string | null;
  readonly resubmits: number;
  readonly fenced: boolean;
  readonly then: 'refresh' | 'fail';
}

export interface FollowTarget {
  readonly proposalId: string;
  readonly lifeBound: bigint;
  readonly expiresAt: number;
  readonly swap: PreparedSwap | null;
  /** This browser made the signature: only then can anything prove it never landed. */
  readonly ownSignature: boolean;
  /** The slot the swap was checked at: nothing it signed can have landed before (0 when unknown). */
  readonly fromSlot: bigint;
  /**
   * The wallet pays the fee, so its signature is the transaction's ID and
   * sends' rules apply. Otherwise "never landed" is never concluded: only
   * landed, failed, or couldn't confirm (README, "After the signature").
   */
  readonly walletPays: boolean;
  readonly pendingOnServer: boolean;
}

export interface WaitingSwap {
  readonly proposalId: string;
  readonly from: SwapChoice['from'];
  readonly to: SwapChoice['to'];
  readonly amount: bigint;
  readonly expiresAt: number;
  readonly prices: PriceSnapshot;
  readonly plannedHere: boolean;
}

export const SWAP_FAILURES_SEEN = ['transaction_failed', 'expired_unlanded'] as const;
export type SwapOutcome = (typeof SWAP_FAILURES_SEEN)[number];

export type SwapState =
  | { readonly phase: 'idle' }
  | { readonly phase: 'waiting'; readonly waiting: WaitingSwap }
  | { readonly phase: 'planning'; readonly choice: SwapChoice }
  | { readonly phase: 'checking'; readonly choice: SwapChoice; readonly proposalId: string }
  | {
      readonly phase: 'ready';
      readonly swap: PreparedSwap;
      readonly changed: boolean;
      readonly held: boolean;
      readonly problem: SigningFailure | null;
    }
  | { readonly phase: 'refreshing'; readonly swap: PreparedSwap; readonly changed: boolean }
  /** The passkey prompt is open; or, once `renewing`, it was given and a fresh quote is being checked. */
  | { readonly phase: 'signing'; readonly swap: PreparedSwap; readonly renewing: boolean }
  | {
      readonly phase: 'confirming';
      readonly target: FollowTarget;
      readonly view: ConfirmView;
      readonly slow: boolean;
      readonly follow: Following;
    }
  | { readonly phase: 'swapped'; readonly target: FollowTarget; readonly transactionId: string }
  | { readonly phase: 'failed'; readonly target: FollowTarget; readonly failure: SwapOutcome }
  | { readonly phase: 'unconfirmed'; readonly target: FollowTarget; readonly follow: Following }
  | { readonly phase: 'refused'; readonly refusal: SwapRefusal }
  | { readonly phase: 'cancelled' | 'not_available' };

export const IDLE: SwapState = { phase: 'idle' };
