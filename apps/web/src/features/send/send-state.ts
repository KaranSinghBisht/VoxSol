import type { Address } from '@solana/kit';
import type { Language } from '@voxsol/spoken-preview';
import type { CheckedTransaction, RefusalReason, SendApproval } from '@voxsol/solana/verify';
import type { SigningFailure } from '@/features/signing/signing-failure';
import type { PriceSnapshot } from './amount';
import type { Mismatch, SendChoice, ValuationRefusal } from './approval';
import type { SendErrorBody } from './contract';
import type { SendPreview } from './preview';

/** How long the sheet shows one copy of a transaction before the browser fetches a fresh one. */
export const FRESH_FOR_MS = 40_000;

/**
 * How old a copy may be when the passkey has been given and still be the
 * one signed; an older one is replaced and checked first. A transaction
 * lands within 150 blocks of its blockhash or never, and a block takes
 * about 218 ms (11 Dec 2026): 30 seconds for a send, and as little as 22
 * for a swap, whose blockhash Jupiter chose. The signature, the post and
 * the server's own margin need what this leaves.
 */
export const SIGN_WITHIN_MS = 10_000;

/** How often a signed send's status is read, on this browser's own RPC and from the server. */
export const POLL_INTERVAL_MS = 2_000;

/**
 * Reads before the screen says "still confirming" and waits for "Check
 * again": three minutes, longer than a signed transaction's life bound
 * takes to pass the finalized height (about 150 + 75 blocks, then 32 more
 * to finalize).
 */
export const MAX_POLLS = 90;

/** Times a signed transaction is posted again when the server never received it. */
export const MAX_RESUBMITS = 2;

/**
 * How long a submit (or a status, a post again or the fence's cancel while
 * following) may go unanswered; then it counts as unavailable, and the
 * send is followed on the chain as unknown.
 */
export const SUBMIT_TIMEOUT_MS = 15_000;

/**
 * Blocks added to the life bound for the browser's RPC lagging the
 * server's: a transaction's blockhash can be from a block up to this far
 * past the newest one this browser has seen. About 16 seconds.
 */
export const LIFE_LAG_BLOCKS = 75n;

/** How long Approve stays held after the sheet's amounts change, so a tap meant for the old one can't land. */
export const CHANGED_HOLD_MS = 1_000;

/** Why nothing was sent, before anything was signed. Each has fixed words (refusal-message.ts). */
export type SendRefusal =
  /** A send route's fixed error code. */
  | { readonly kind: 'server'; readonly error: SendErrorBody }
  /** The browser's own check refused the server's transaction. */
  | { readonly kind: 'check'; readonly reason: RefusalReason }
  /** The server's facts differ from what the user chose, or from the chain this browser reads. */
  | { readonly kind: 'mismatch'; readonly mismatch: Mismatch }
  /** A rupee or dollar amount the browser won't convert (rate-bands.ts). */
  | { readonly kind: 'valuation'; readonly reason: ValuationRefusal }
  /** Signing failed in a way trying again won't fix. */
  | { readonly kind: 'signing'; readonly failure: SigningFailure }
  /** The preview library refused to read this send out. */
  | { readonly kind: 'preview' }
  /** The server refused the session: sign in again. */
  | { readonly kind: 'signed_out' }
  /** VoxSol didn't answer, or asked to slow down. */
  | { readonly kind: 'unreachable'; readonly rateLimited: boolean };

/** A send the browser has checked and can offer for approval. */
export interface PreparedSend {
  readonly proposalId: string;
  readonly choice: SendChoice;
  /** Built in this browser (approval.ts); what the check passed and the passkey approves. */
  readonly approval: SendApproval;
  /** What checkTransaction returned: the only thing useSigner will sign. */
  readonly checked: CheckedTransaction;
  /** Written in this browser from the check's own simulation. */
  readonly preview: SendPreview;
  /** The page's language when the send started: previews of fresh copies use it too. */
  readonly language: Language;
  /** The server's prices, used only for the "about" values and a rupee or dollar amount. */
  readonly prices: PriceSnapshot;
  /**
   * The highest block height this transaction can land at, by this
   * browser's own RPC when it was checked: the newest blockhash's last
   * valid height plus LIFE_LAG_BLOCKS. Never the server's figure.
   */
  readonly lifeBound: bigint;
  /** When the proposal stops accepting an approval, epoch milliseconds. */
  readonly expiresAt: number;
  /** When the sheet should show a fresh copy instead, on the controller's clock. */
  readonly freshUntil: number;
  /** Until when this copy itself may be signed (SIGN_WITHIN_MS). */
  readonly signableUntil: number;
}

/**
 * What the screen says while a signed send is followed. The words come
 * from what the server last said; only this browser's own RPC moves the
 * send on to sent or failed (send-follow.ts).
 */
export type ConfirmView = 'sending' | 'submitted' | 'unknown' | 'server_final';

/** A signed send being followed until this browser's own RPC decides it. */
export interface Following {
  /** The signed transaction, to post again if the server never got it; null for a resumed send. */
  readonly signedWire: string | null;
  /** The wallet's signature: the transaction's ID on chain. */
  readonly signature: string;
  readonly resubmits: number;
  /** True once the server answered a cancel with `cancelled`: it can never claim this proposal. */
  readonly fenced: boolean;
  /** Once the chain shows it can't land: fetch a fresh copy for a new tap, or say it failed. */
  readonly then: 'refresh' | 'fail';
}

/** The send a signature belongs to, as far as following it needs. */
export interface FollowTarget {
  readonly proposalId: string;
  /**
   * The highest block height the transaction can land at: this browser's
   * own bound from the check, or for a send resumed after a reload, the
   * claimed transaction's last valid height as stored.
   */
  readonly lifeBound: bigint;
  /** When the proposal stops accepting an approval, epoch milliseconds. */
  readonly expiresAt: number;
  /** The send as prepared in this session, which a fresh copy is checked against; null when resumed. */
  readonly send: PreparedSend | null;
  /**
   * Whether this browser made the signature (signed here, or remembered from
   * signing here before a reload). Only then can "not found" prove that
   * nothing left the wallet; otherwise the follow ends in sent, failed with
   * the fee paid, or "couldn't confirm".
   */
  readonly ownSignature: boolean;
  /**
   * The server listed the proposal as still pending or approved when this
   * signature was picked up again: "couldn't confirm" then offers Cancel,
   * a fence that never unlocks a second signature.
   */
  readonly pendingOnServer: boolean;
}

/** An open send the server listed after a reload or in another tab, still to be reviewed or cancelled. */
export interface WaitingSend {
  readonly proposalId: string;
  readonly token: SendChoice['token'];
  /** Base units: the exact amount, reviewed as a token amount. */
  readonly amount: bigint;
  readonly recipient: Address;
  readonly expiresAt: number;
  readonly prices: PriceSnapshot;
  /** Planned in this browser (signed-memory.ts): only then may it be reviewed here; else Cancel only. */
  readonly plannedHere: boolean;
}

/**
 * How a signed send failed, by this browser's own RPC: it landed with an
 * error (only the fee was paid), or it can no longer land and didn't
 * (nothing left the wallet).
 */
export const SIGNED_FAILURES = ['transaction_failed', 'expired_unlanded'] as const;
export type SignedOutcome = (typeof SIGNED_FAILURES)[number];

/**
 * Every state of a send, from the form to the outcome:
 * - idle: the form and the command box;
 * - waiting: an open send from before a reload, or from another tab, to
 *   review (checked again from scratch) or cancel; one this browser didn't
 *   plan, to cancel only;
 * - planning: the server is preparing the transaction;
 * - checking: this browser is checking it on its own RPC connection;
 * - ready: the approval sheet. `changed` once a fresh copy would show
 *   other amounts, until the user approves or cancels; `held` for a moment
 *   after that, Approve can't be pressed; `problem` after a passkey prompt
 *   that didn't sign;
 * - refreshing: fetching and checking a fresh copy, the sheet held;
 * - signing: the passkey prompt is open (no Cancel: the prompt is Privy's);
 * - confirming: signed, and not yet decided on this browser's own RPC
 *   (view `sending` while the submit is still on its way); `slow` once
 *   reading stopped, until "Check again";
 * - sent: finalized without error, as this browser's own RPC reads it;
 * - failed: landed with an error (only the fee was paid), or can no longer
 *   land and didn't (nothing left the wallet), as this browser reads it;
 * - unconfirmed: too long ago for its RPC to say, or a signature this
 *   browser didn't make: the user checks their balance and activity before
 *   sending again;
 * - refused: stopped before anything was signed, with the reason;
 * - cancelled: the user called it off before signing;
 * - not_available: the send routes aren't there yet.
 */
export type SendState =
  | { readonly phase: 'idle' }
  | { readonly phase: 'waiting'; readonly waiting: WaitingSend }
  | { readonly phase: 'planning'; readonly choice: SendChoice }
  | { readonly phase: 'checking'; readonly choice: SendChoice; readonly proposalId: string }
  | {
      readonly phase: 'ready';
      readonly send: PreparedSend;
      readonly changed: boolean;
      readonly held: boolean;
      readonly problem: SigningFailure | null;
    }
  | { readonly phase: 'refreshing'; readonly send: PreparedSend; readonly changed: boolean }
  /** The passkey prompt is open; or, once `renewing`, it was given and a fresh copy is being checked. */
  | { readonly phase: 'signing'; readonly send: PreparedSend; readonly renewing: boolean }
  | {
      readonly phase: 'confirming';
      readonly target: FollowTarget;
      readonly view: ConfirmView;
      readonly slow: boolean;
      readonly follow: Following;
    }
  | { readonly phase: 'sent'; readonly target: FollowTarget; readonly signature: string }
  | { readonly phase: 'failed'; readonly target: FollowTarget; readonly failure: SignedOutcome }
  | { readonly phase: 'unconfirmed'; readonly target: FollowTarget; readonly follow: Following }
  | { readonly phase: 'refused'; readonly refusal: SendRefusal }
  | { readonly phase: 'cancelled' | 'not_available' };

export type SendPhase = SendState['phase'];

export const IDLE: SendState = { phase: 'idle' };
