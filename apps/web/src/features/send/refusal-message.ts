import type { RefusalReason } from '@voxsol/solana/verify';
import type { SigningFailure } from '@/features/signing/signing-failure';
import type { Mismatch, ValuationRefusal } from './approval';
import type { SendError, SendErrorBody } from './contract';
import type { SendRefusal } from './send-state';

/**
 * Every refusal as a key in the message files, so the screen shows fixed
 * words in the page's language and never a server's text. Sentences that
 * already exist elsewhere are reused: the cap, the reserve and the fee
 * under "Limits", screening under "Screening", an unknown contact under
 * "UnknownReason", signing under "SigningFailure".
 */

/** Server codes worded under Send.errors; the rest reuse another namespace (below). */
export const SEND_ERROR_MESSAGES = [
  'invalid_request',
  'unauthorized',
  'onboarding_required',
  'wrong_wallet',
  'proposal_not_found',
  'book_mismatch',
  'contact_changed',
  'not_pending',
  'expired',
  'blockhash_expired',
  'too_many_pending',
  'send_in_flight',
  'reissue_limit',
  'amount_invalid',
  'token_amount_required',
  'recipient_invalid',
  'insufficient_balance',
  'simulation_failed',
  'check_refused',
  'transaction_mismatch',
  'request_gone',
  'request_answered',
  'request_expired',
  'request_paused',
  'request_mismatch',
  'signature_invalid',
  'too_many_this_hour',
  'rate_limited',
  'chain_unavailable',
  'unavailable',
] as const satisfies readonly SendError[];
export type SendErrorMessage = (typeof SEND_ERROR_MESSAGES)[number];

/** The browser check's refusals, in groups a person can act on (CheckRefusal in the message files). */
export const CHECK_MESSAGES = [
  'unreachable',
  'would_fail',
  'state_changed',
  'fee_too_high',
  'deposit_too_high',
  'recipient',
  'mismatch',
] as const;
export type CheckMessage = (typeof CHECK_MESSAGES)[number];

export type RefusalMessage =
  | { readonly namespace: 'SendErrors'; readonly key: SendErrorMessage }
  | { readonly namespace: 'SendMismatch'; readonly key: Mismatch }
  | { readonly namespace: 'SendValuation'; readonly key: ValuationRefusal }
  | { readonly namespace: 'CheckRefusal'; readonly key: CheckMessage }
  | { readonly namespace: 'SigningFailure'; readonly key: SigningFailure }
  | {
      readonly namespace: 'Screening';
      readonly key: 'own_wallet_blocked' | 'recipient_blocked' | 'check_unavailable';
    }
  | { readonly namespace: 'UnknownReason'; readonly key: 'unknown_contact' }
  | {
      readonly namespace: 'Limits';
      readonly key: 'value_unknown' | 'sol_reserve_empty' | 'fee_short';
    }
  | { readonly namespace: 'Limits'; readonly key: 'sol_reserve'; readonly max: string }
  | { readonly namespace: 'Limits'; readonly key: 'new_wallet_minimum'; readonly min: string }
  /** `value` in rupees, for the screen to format. */
  | { readonly namespace: 'Limits'; readonly key: 'over_cap'; readonly value: number | null }
  | { readonly namespace: 'Auth'; readonly key: 'sessionEnded' | 'serverError' }
  | { readonly namespace: 'Send'; readonly key: 'slowDown' | 'previewUnavailable' };

function serverMessage(body: SendErrorBody): RefusalMessage {
  const { error } = body;
  switch (error) {
    case 'unknown_contact':
      return { namespace: 'UnknownReason', key: 'unknown_contact' };
    case 'own_wallet_blocked':
    case 'recipient_blocked':
      return { namespace: 'Screening', key: error };
    case 'screening_unavailable':
      return { namespace: 'Screening', key: 'check_unavailable' };
    case 'value_unknown':
    case 'fee_short':
      return { namespace: 'Limits', key: error };
    case 'over_cap':
      return { namespace: 'Limits', key: 'over_cap', value: numberOf(body.valueInr) };
    case 'sol_reserve':
      return body.maxSol === undefined
        ? { namespace: 'Limits', key: 'sol_reserve_empty' }
        : { namespace: 'Limits', key: 'sol_reserve', max: body.maxSol };
    case 'new_wallet_minimum':
      // Without its figure, the words for what the network would have said.
      return body.minSol === undefined
        ? { namespace: 'SendErrors', key: 'simulation_failed' }
        : { namespace: 'Limits', key: 'new_wallet_minimum', min: body.minSol };
    default:
      return { namespace: 'SendErrors', key: error };
  }
}

function numberOf(decimal: string | undefined): number | null {
  return decimal === undefined ? null : Number(decimal);
}

const CHECK_GROUPS: Partial<Record<RefusalReason, CheckMessage>> = {
  simulation_unavailable: 'unreachable',
  lookup_table_unavailable: 'unreachable',
  simulation_failed: 'would_fail',
  state_changed: 'state_changed',
  fee_too_high: 'fee_too_high',
  fee_mismatch: 'fee_too_high',
  deposit_too_high: 'deposit_too_high',
  recipient_is_sender: 'recipient',
  recipient_is_program: 'recipient',
  recipient_is_token_account: 'recipient',
  recipient_not_wallet: 'recipient',
};

/**
 * A check refusal's words. The reserve reuses the Limits sentence; every
 * reason not grouped above (a wrong recipient, token or amount, another
 * movement, an instruction or signer that isn't allowed, a malformed
 * transaction) means the server sent something other than what was asked
 * for, and says exactly that.
 */
export function checkMessageOf(reason: RefusalReason): RefusalMessage {
  if (reason === 'sol_reserve') return { namespace: 'Limits', key: 'sol_reserve_empty' };
  return { namespace: 'CheckRefusal', key: CHECK_GROUPS[reason] ?? 'mismatch' };
}

/** The words for a refusal. */
export function refusalMessage(refusal: SendRefusal): RefusalMessage {
  switch (refusal.kind) {
    case 'server':
      return serverMessage(refusal.error);
    case 'check':
      return checkMessageOf(refusal.reason);
    case 'mismatch':
      return { namespace: 'SendMismatch', key: refusal.mismatch };
    case 'valuation':
      return { namespace: 'SendValuation', key: refusal.reason };
    case 'signing':
      return { namespace: 'SigningFailure', key: refusal.failure };
    case 'preview':
      return { namespace: 'Send', key: 'previewUnavailable' };
    case 'signed_out':
      return { namespace: 'Auth', key: 'sessionEnded' };
    case 'unreachable':
      return refusal.rateLimited
        ? { namespace: 'Send', key: 'slowDown' }
        : { namespace: 'Auth', key: 'serverError' };
  }
}
