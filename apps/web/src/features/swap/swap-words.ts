import { checkMessageOf } from '@/features/send/refusal-message';
import type { SwapRefusal } from './swap-state';

/**
 * Every refusal as a key in the message files (under "Swap", or the check's
 * "CheckRefusal" and "SigningFailure"), with the figure it carries: fixed
 * words in the page's language, never a server's text. Over the beta's
 * limit, it is the sentence Send has too, with the value in rupees for the
 * screen to format.
 */
export type SwapWords =
  | { readonly namespace: 'Swap'; readonly key: string; readonly values?: Record<string, string> }
  | { readonly namespace: 'Limits'; readonly key: 'over_cap'; readonly value: number }
  | { readonly namespace: 'CheckRefusal'; readonly key: string }
  | { readonly namespace: 'SigningFailure'; readonly key: string };

function serverWords(refusal: Extract<SwapRefusal, { kind: 'server' }>): SwapWords {
  const { error, valueInr, maxSol, feePercent } = refusal.error;
  if (error === 'over_cap' && valueInr !== undefined) {
    return { namespace: 'Limits', key: 'over_cap', value: Number(valueInr) };
  }
  if (error === 'sol_reserve') {
    return maxSol === undefined
      ? { namespace: 'Swap', key: 'errors.sol_reserve_none' }
      : { namespace: 'Swap', key: 'errors.sol_reserve', values: { maxSol } };
  }
  if (error === 'fee_too_high') {
    return feePercent === undefined
      ? { namespace: 'Swap', key: 'errors.fee_too_high_unknown' }
      : { namespace: 'Swap', key: 'errors.fee_too_high', values: { feePercent } };
  }
  return { namespace: 'Swap', key: `errors.${error === 'over_cap' ? 'value_unknown' : error}` };
}

function approvalWords(refusal: Extract<SwapRefusal, { kind: 'approval' }>['refusal']): SwapWords {
  switch (refusal.kind) {
    case 'mismatch':
      return { namespace: 'Swap', key: `mismatch.${refusal.mismatch}` };
    case 'valuation':
      return { namespace: 'Swap', key: `valuation.${refusal.reason}` };
    case 'fee':
      return {
        namespace: 'Swap',
        key: 'errors.fee_too_high',
        values: { feePercent: refusal.feePercent },
      };
    case 'rate':
      return { namespace: 'Swap', key: `rate.${refusal.reason}` };
  }
}

/** A stale price says how old it was, by the chain's clock and slots, when it was too old. */
function oracleWords(refusal: Extract<SwapRefusal, { kind: 'oracle' }>): SwapWords {
  const { reason, ages } = refusal;
  if (reason !== 'oracle_stale' || ages === undefined || ages.slots < 0n || ages.seconds < 0n) {
    return { namespace: 'Swap', key: `oracle.${reason}` };
  }
  const values = { seconds: ages.seconds.toString(), slots: ages.slots.toString() };
  return { namespace: 'Swap', key: 'oracle.oracle_stale_aged', values };
}

export function swapWordsOf(refusal: SwapRefusal): SwapWords {
  switch (refusal.kind) {
    case 'server':
      return serverWords(refusal);
    case 'check':
      // The reserve has its own swap sentence; every other reason is the check's group.
      return refusal.reason === 'sol_reserve'
        ? { namespace: 'Swap', key: 'errors.sol_reserve_none' }
        : { namespace: 'CheckRefusal', key: checkMessageOf(refusal.reason).key };
    case 'approval':
      return approvalWords(refusal.refusal);
    case 'oracle':
      return oracleWords(refusal);
    case 'signing':
      return { namespace: 'SigningFailure', key: refusal.failure };
    case 'preview':
      return { namespace: 'Swap', key: 'previewUnavailable' };
    case 'signed_out':
      return { namespace: 'Swap', key: 'signedOut' };
    case 'unreachable':
      return { namespace: 'Swap', key: refusal.rateLimited ? 'slowDown' : 'unreachable' };
  }
}
