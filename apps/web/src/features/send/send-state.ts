import type { RefusalReason } from '@voxsol/solana/verify';
import type { CheckedTransaction, SendApproval } from '@voxsol/solana/verify';
import type { SigningFailure } from '@/features/signing/signing-failure';
import type { PriceSnapshot } from './amount';
import type { Mismatch, SendChoice } from './approval';
import type { SendErrorBody, SendFailure } from './contract';
import type { SendPreview } from './preview';

/**
 * How long a checked transaction is offered for approval before the
 * browser fetches a fresh one. A blockhash lives 150 blocks, about a
 * minute; this leaves time for the passkey and the submit.
 */
export const FRESH_FOR_MS = 40_000;

/** How often a submitted send's status is asked for. */
export const POLL_INTERVAL_MS = 2_000;

/** Status checks before the screen says "still confirming" and waits for "Check again". */
export const MAX_POLLS = 45;

/** Times a signed transaction is posted again when the server never received it. */
export const MAX_RESUBMITS = 2;

/** Why nothing was sent, before anything left the wallet. Each has fixed words (refusal-message.ts). */
export type SendRefusal =
  /** A send route's fixed error code. */
  | { readonly kind: 'server'; readonly error: SendErrorBody }
  /** The browser's own check refused the server's transaction. */
  | { readonly kind: 'check'; readonly reason: RefusalReason }
  /** The server's facts differ from what the user chose. */
  | { readonly kind: 'mismatch'; readonly mismatch: Mismatch }
  /** Signing failed in a way trying again won't fix. */
  | { readonly kind: 'signing'; readonly failure: SigningFailure }
  /** The preview library refused to read this send out. */
  | { readonly kind: 'preview' }
  /** The server refused the session: sign in again. */
  | { readonly kind: 'signed_out' }
  /** VoxSol didn't answer, or asked to slow down. */
  | { readonly kind: 'unreachable'; readonly rateLimited: boolean };

/** A signed transaction the server may not have received: posted again only if it never arrived. */
export interface PendingSubmit {
  readonly signedWire: string;
  readonly resubmits: number;
}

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
  /** The server's prices, used only for the "about" values. */
  readonly prices: PriceSnapshot;
  /** When the proposal stops accepting an approval, epoch milliseconds. */
  readonly expiresAt: number;
  /** When this transaction should be replaced by a fresh one, on the controller's clock. */
  readonly freshUntil: number;
}

/**
 * Every state of a send, from the form to the outcome:
 * - idle: the form and the command box;
 * - planning: the server is preparing the transaction;
 * - checking: this browser is checking it on its own RPC connection;
 * - ready: the approval sheet. `changed` once a fresh transaction would
 *   show other amounts; `problem` after a passkey prompt that didn't sign;
 * - refreshing: fetching and checking a fresh transaction (blockhash about
 *   to expire), the sheet held without Approve;
 * - signing: the passkey prompt is open;
 * - submitting: the signed transaction is on its way to the server;
 * - confirming: submitted, waiting for the chain; `slow` once polling stopped;
 * - sent: finalized on chain;
 * - failed: submitted and failed (SendFailure says whether only the fee was paid);
 * - refused: stopped before anything was sent, with the reason;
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
      readonly problem: SigningFailure | null;
    }
  | { readonly phase: 'refreshing'; readonly send: PreparedSend }
  | { readonly phase: 'signing'; readonly send: PreparedSend }
  | { readonly phase: 'submitting'; readonly send: PreparedSend }
  | {
      readonly phase: 'confirming';
      readonly send: PreparedSend;
      readonly signature: string | null;
      readonly slow: boolean;
      readonly pending: PendingSubmit;
    }
  | { readonly phase: 'sent'; readonly send: PreparedSend; readonly signature: string | null }
  | { readonly phase: 'failed'; readonly send: PreparedSend; readonly failure: SendFailure }
  | { readonly phase: 'refused'; readonly refusal: SendRefusal }
  | { readonly phase: 'cancelled' | 'not_available' };

export type SendPhase = SendState['phase'];

export const IDLE: SendState = { phase: 'idle' };
