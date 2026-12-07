import type { Language } from '@voxsol/spoken-preview';
import type { CheckedTransaction, RefusalReason, SendApproval } from '@voxsol/solana/verify';
import type { SigningFailure } from '@/features/signing/signing-failure';
import type { PriceSnapshot } from './amount';
import type { Mismatch, SendChoice, ValuationRefusal } from './approval';
import type { SendErrorBody } from './contract';
import type { SendPreview } from './preview';

/**
 * How long a checked transaction is offered for approval before the
 * browser fetches a fresh one. A blockhash lives 150 blocks, about a
 * minute; this leaves time for the passkey and the submit.
 */
export const FRESH_FOR_MS = 40_000;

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
 * Blocks added to the life bound for the browser's RPC lagging the
 * server's: a transaction's blockhash can be from a block up to this far
 * past the newest one this browser has seen. About 30 seconds.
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
  /** When this transaction should be replaced by a fresh one, on the controller's clock. */
  readonly freshUntil: number;
}

/**
 * What the screen says while a signed send is followed. The words come
 * from what the server last said; only this browser's own RPC moves the
 * send on to sent or failed (send-follow.ts).
 */
export type ConfirmView = 'submitted' | 'unknown' | 'server_final';

/** A signed send being followed until this browser's own RPC decides it. */
export interface Following {
  readonly signedWire: string;
  /** The wallet's signature: the transaction's ID on chain, read from the signed bytes here. */
  readonly signature: string;
  readonly resubmits: number;
  /** True once the server answered a cancel with `cancelled`: it can never claim this proposal. */
  readonly fenced: boolean;
  /** Once the chain shows it can't land: fetch a fresh copy for a new tap, or say it failed. */
  readonly then: 'refresh' | 'fail';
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
 * - planning: the server is preparing the transaction;
 * - checking: this browser is checking it on its own RPC connection;
 * - ready: the approval sheet. `changed` once a fresh copy would show
 *   other amounts, until the user approves or cancels; `held` for a moment
 *   after that, Approve can't be pressed; `problem` after a passkey prompt
 *   that didn't sign;
 * - refreshing: fetching and checking a fresh copy, the sheet held;
 * - signing: the passkey prompt is open (no Cancel: the prompt is Privy's);
 * - submitting: the signed transaction is on its way to the server;
 * - confirming: signed, and not yet decided on this browser's own RPC;
 *   `slow` once reading stopped, until "Check again";
 * - sent: finalized without error, as this browser's own RPC reads it;
 * - failed: landed with an error (only the fee was paid), or can no longer
 *   land and didn't (nothing left the wallet), as this browser reads it;
 * - refused: stopped before anything was signed, with the reason;
 * - cancelled: the user called it off before signing;
 * - not_available: the send routes aren't there yet.
 */
export type SendState =
  | { readonly phase: 'idle' }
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
  | { readonly phase: 'signing'; readonly send: PreparedSend }
  | { readonly phase: 'submitting'; readonly send: PreparedSend; readonly follow: Following }
  | {
      readonly phase: 'confirming';
      readonly send: PreparedSend;
      readonly view: ConfirmView;
      readonly slow: boolean;
      readonly follow: Following;
    }
  | { readonly phase: 'sent'; readonly send: PreparedSend; readonly signature: string }
  | { readonly phase: 'failed'; readonly send: PreparedSend; readonly failure: SignedOutcome }
  | { readonly phase: 'refused'; readonly refusal: SendRefusal }
  | { readonly phase: 'cancelled' | 'not_available' };

export type SendPhase = SendState['phase'];

export const IDLE: SendState = { phase: 'idle' };
