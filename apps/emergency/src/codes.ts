import { ROOT_REFUSALS } from '@voxsol/allowance';
import { REFUSAL_REASONS } from '@voxsol/solana/check';

/** Reasons this page will say out loud. A library reason not in this set becomes `unavailable`. */
export const PAGE_CODES = [
  'program_not_allowed',
  'fee_payer',
  'extra_signer',
  'signature_present',
  'lookup_table',
  'fee_too_high',
  'compute_budget_invalid',
  'malformed_transaction',
  'money_elsewhere',
  'transfer_not_home',
  'sol_not_home',
  'rent_not_home',
  'simulation_failed',
  'simulation_unavailable',
  'config_missing',
  'nothing_to_do',
  'chain_unavailable',
  'wallet_rejected',
  'wallet_unsure',
  'wallet_unsupported',
  'maybe_sent',
  'rpc_rejected',
  'message_changed',
  'unavailable',
  'inner_program',
  'instruction_not_allowed',
  'wrong_network',
  'unconfirmed',
  'config_changed',
] as const;

const KNOWN = new Set<string>([...PAGE_CODES, ...ROOT_REFUSALS, ...REFUSAL_REASONS]);

export type Check<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly code: string };

export function pass<T>(value: T): Check<T> {
  return { ok: true, value };
}

export function fail<T = never>(code: string): Check<T> {
  return { ok: false, code: knownCode(code) };
}

/** A fixed code. Anything the page does not recognise becomes `unavailable`, so a library string cannot leak. */
export function knownCode(reason: string): string {
  return KNOWN.has(reason) ? reason : 'unavailable';
}
