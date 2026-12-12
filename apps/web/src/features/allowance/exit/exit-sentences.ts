import type { PresetDifferenceCode } from '@voxsol/allowance';
import type { GateCode } from '../gate/constants';
import type { SubmitResult } from '../gate/submit';

/** A submit call that sent nothing. `journal_failed` is included even though an exit is usually sent anyway. */
export type SubmitFailure = Extract<SubmitResult, { ok: false }>['code'];

/**
 * Codes only a setup step returns. An exit never meets one: it does not
 * check a pin, take the lock, or match a preset being created.
 * `unexpected_role` is also a root refusal, so an exit can meet that one.
 */
type SetupOnlyCode =
  | Exclude<PresetDifferenceCode, 'unexpected_role'>
  | 'pin_mismatch'
  | 'unresolved_journal'
  | 'corrupt'
  | 'busy'
  | 'locks_unavailable'
  | 'step_not_landed'
  | 'sol_reserve';

/**
 * Codes a pay or a trade can return. An exit never meets one: it does not
 * pay a contact, bound a route, or read the device key's fee balance.
 * Shared names (`fee_payer`, `wrong_amount`, and the rest of the root list)
 * stay on the exit, because an exit can meet those.
 */
type SpendOnlyCode =
  | 'no_allowance'
  | 'not_this_browser'
  | 'not_a_contact'
  | 'token_not_covered'
  | 'over_today'
  | 'over_all'
  | 'more_than_held'
  | 'payee_no_account'
  | 'fee_low'
  | 'unfinished'
  | 'payee_owner'
  | 'payee_mint'
  | 'payee_program'
  | 'payee_changed'
  | 'rate_bound'
  | 'oracle_needed'
  | 'prices_disagree'
  | 'device_unavailable'
  | 'invalid_approval'
  | 'unexpected_instruction'
  | 'swig_instruction_count'
  | 'account_from_lookup_table'
  | 'not_sign_v2'
  | 'malformed_sign_v2'
  | 'wrong_swig'
  | 'wrong_wallet'
  | 'wrong_role'
  | 'inner_count'
  | 'inner_names_device'
  | 'not_transfer_checked'
  | 'wrong_source'
  | 'wrong_token'
  | 'wrong_decimals'
  | 'wrong_recipient'
  | 'not_a_route'
  | 'route_accounts'
  | 'wrong_route_authority'
  | 'wrong_output_token'
  | 'input_too_high'
  | 'output_too_low'
  | 'route_fee'
  | 'not_observed_for_allowance'
  | 'unexpected_movement'
  | 'account_closed';

/**
 * Codes only the fee-float sweep returns. The exit says that money stayed
 * on this phone, instead of one of these.
 */
type SweepOnlyCode =
  | 'sweep_destination'
  | 'sweep_instruction'
  | 'sweep_writable'
  | 'sweep_remainder'
  | 'sweep_overdraw'
  | 'sweep_gain';

/** Every reason an exit can show, except a throw, which stays on the generic sentence. */
export type ExitCode =
  Exclude<GateCode, SetupOnlyCode | SpendOnlyCode | SweepOnlyCode> | SubmitFailure;

/**
 * The codes that have a sentence in both languages. A missing one fails
 * typecheck here, and the copy test fails if either language has no words for it.
 */
export const EXIT_CODES = {
  nothing_to_do: true,
  invalid_input: true,
  too_large: true,
  too_many_accounts: true,
  chain_unavailable: true,
  malformed_transaction: true,
  extra_signer: true,
  signature_present: true,
  program_not_allowed: true,
  inner_program: true,
  compute_budget_invalid: true,
  simulation_failed: true,
  simulation_unavailable: true,
  observation_incomplete: true,
  state_changed: true,
  fee_mismatch: true,
  lookup_table_mismatch: true,
  config_missing: true,
  wallet_mismatch: true,
  invalid_expected: true,
  inconsistent_addresses: true,
  removes_root: true,
  duplicate_role: true,
  role_not_present: true,
  role_remains: true,
  role_removed: true,
  unexpected_role: true,
  role_changed: true,
  root_changed: true,
  rent_claimer_changed: true,
  tail_changed: true,
  next_id_changed: true,
  header_changed: true,
  fee_payer: true,
  extra_signature: true,
  fee_too_high: true,
  account_not_observed: true,
  unexpected_lamports: true,
  unexpected_tokens: true,
  wrong_amount: true,
  wrong_owner: true,
  wrong_mint: true,
  authority_changed: true,
  not_closed: true,
  wallet_below_rent: true,
  stale: true,
  already_sent: true,
  not_checked: true,
  changed_after_signing: true,
  journal_failed: true,
} as const satisfies Record<ExitCode, true>;

export function isExitCode(code: string): code is ExitCode {
  return Object.prototype.hasOwnProperty.call(EXIT_CODES, code);
}

export function exitCodeKey(code: ExitCode): `codes.${ExitCode}` {
  return `codes.${code}`;
}
