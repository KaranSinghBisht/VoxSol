import 'server-only';
import type { CallToolResult } from '@modelcontextprotocol/server';
import type { TokenSymbol } from '@voxsol/intents/tokens';
import * as z from 'zod';
import { takesCurrencyAmount } from '@/features/send/rate-bands';
import { notAnswered, type AgentStatusRow, type AskRefusal, type ToolContext } from './tool-kit';

/**
 * Fixed sentences. A tool never builds one from text the model sent. A model
 * reads them first, so they say "the user", never "you".
 */
export const PAUSED = 'Requests are paused, so nothing was asked for.';
export const UNKNOWN_CONTACT = "That contact is not in the user's VoxSol address book.";
export const NOT_WAITING = 'That request is not waiting.';
export const TOO_LATE =
  'It is too late to cancel that request. The user has already opened it in VoxSol.';
export const LIMITED =
  'Nothing was asked for. VoxSol allows three requests waiting at once, and ten in an hour.';
export const DELETING = 'Nothing was asked for. The user has asked to delete this account.';
export const PAUSE_SET = 'AI requests are paused. Only the user can lift this, in the VoxSol app.';
export const CANCELLED = 'That request was cancelled. Nothing was sent.';
export const OPENED = 'Opened in VoxSol.';
export const NOTE = 'Nothing has moved. The user must approve it in VoxSol.';
export const QUOTE_NOTE =
  "This is an estimate from VoxSol's prices. The app shows the exact minimum before anything is approved. Nothing has moved.";
export const QUOTE_NONE =
  "An estimate isn't available right now. The app shows the exact minimum before anything is approved.";
export const NONE_YET = 'No requests yet.';
export const NOT_ASKED = 'Nothing was asked for.';
export const SOL_IN_SOL =
  'Nothing was asked for. VoxSol takes an amount of SOL in SOL only: work it out from the price and ask again. Rupees and dollars work for USDC and USDT.';
export const UNSURE =
  'It is not certain whether that was asked for. Check get_approval_status before asking again.';
export const NOT_CANCELLED =
  'That request could not be cancelled just now. The user can decline it in the VoxSol app.';
export const NOT_PAUSED =
  'AI requests could not be paused just now. The user can pause them in the VoxSol app.';
/** The allowance signs on the phone and pays by itself, so its payments are not in this list. */
const MAIN_WALLET_ONLY = 'Payments from the AI allowance are not listed here.';
export const ACTIVITY_NONE = `No sends or swaps from the main wallet yet. ${MAIN_WALLET_ONLY}`;
export const ACTIVITY_LATEST = `The user's latest sends and swaps from the main wallet. ${MAIN_WALLET_ONLY}`;
export const UNREADABLE = 'That is not available right now. Try again in a minute.';

/** A propose tool changes nothing until the user approves it in the app. */
export const ASKS = { readOnlyHint: false, idempotentHint: false, openWorldHint: false } as const;

/** Pause and cancel can be repeated: the second call changes nothing further. */
export const STOPS = { readOnlyHint: false, idempotentHint: true, openWorldHint: false } as const;

const MARK = { inr: '₹', usd: '$' } as const;

export interface AskFields {
  readonly kind: 'swap' | 'send';
  readonly from: string | null;
  readonly to: string | null;
  readonly token: string | null;
  readonly amount: string;
  readonly unit: 'token' | 'inr' | 'usd';
  readonly contactEnding: string | null;
}

/** A sentence from the typed fields only. Null when those fields do not form an ask. */
export function askSummary(ask: AskFields): string | null {
  if (ask.kind === 'swap' && ask.from !== null && ask.to !== null) {
    return ask.unit === 'token'
      ? `Swap ${ask.amount} ${ask.from} to ${ask.to}`
      : `Swap ${MARK[ask.unit]}${ask.amount} of ${ask.from} to ${ask.to}`;
  }
  if (ask.kind === 'send' && ask.token !== null && ask.contactEnding !== null) {
    const head =
      ask.unit === 'token'
        ? `Send ${ask.amount} ${ask.token}`
        : `Send ${MARK[ask.unit]}${ask.amount} of ${ask.token}`;
    return `${head} to the contact ending ${ask.contactEnding}`;
  }
  return null;
}

/** What a propose tool answers once its ask is stored. */
export const Waiting = z.strictObject({
  status: z.literal('waiting'),
  id: z.uuid(),
  summary: z.string(),
  note: z.string(),
  approveUrl: z.string(),
  expiresAt: z.string(),
  secondsLeft: z.number().int().nonnegative(),
});

const REFUSALS: Readonly<Record<AskRefusal, string>> = {
  paused: PAUSED,
  limited: LIMITED,
  unknown_contact: UNKNOWN_CONTACT,
  deleting: DELETING,
};

/**
 * Every form takes an amount of SOL in SOL (send/rate-bands.ts), so an ask for
 * rupees of it could never be approved: the user would only see "No thanks".
 */
export function solInMoney(token: TokenSymbol, unit: AskFields['unit']): boolean {
  return unit !== 'token' && !takesCurrencyAmount(token);
}

/** Why the ask was not stored, as the model reads it. */
export function refusedAsk(reason: AskRefusal): CallToolResult {
  return notAnswered(REFUSALS[reason]);
}

const PROPOSAL_WORD = {
  submitted: 'on its way',
  finalized: 'done',
  failed: 'failed',
  expired: 'expired',
  cancelled: 'cancelled',
  pending: 'being approved',
  approved: 'being approved',
} as const;

/** Prefer a proposal that has left the ask, so a finished payment stays visible. */
export function plainStatus(row: AgentStatusRow): string {
  if (row.allowancePaid) return 'Paid from the AI allowance.';
  if (row.allowanceClaimed) return OPENED;
  if (row.proposalStatus !== null) return PROPOSAL_WORD[row.proposalStatus];
  if (row.status === 'pending') return 'waiting';
  return row.status;
}

/** A connection with no grant id stores nothing and reads no other connection's asks. */
export function grantReady({ grantId, clientName }: ToolContext): boolean {
  return grantId !== '' && clientName !== '';
}
