// Every reason checkAllowanceTransaction can refuse for. A fixed list, so the
// app translates each and logs carry it as a code; a refusal never holds
// free text, an address or anything a server sent.

export const ALLOWANCE_REFUSALS = [
  /** The approval itself is malformed: a bad address, or an amount, a minimum or a maximum of zero. */
  'invalid_approval',

  // Who signs and pays
  /** The fee payer is not the device key. */
  'fee_payer',
  /** A signature is needed from someone besides the device key. */
  'extra_signer',

  // Top-level instructions
  /** An instruction other than the compute budget and the one Swig instruction. */
  'unexpected_instruction',
  /** No Swig instruction, or more than one. */
  'swig_instruction_count',
  /** Two limits or two prices, a limit over 1,400,000 units, or a price without a limit. */
  'compute_budget_invalid',
  /** The priority fee the device key would pay is over the approved most. */
  'fee_too_high',
  /** A payment that uses a lookup table, or a swap that names one of the allowance's accounts only in one. */
  'account_from_lookup_table',

  // The Swig instruction
  /** A Swig instruction other than SignV2 (adding or removing a role, closing...). */
  'not_sign_v2',
  /** SignV2 data that does not parse exactly: lengths, indexes or the authority payload. */
  'malformed_sign_v2',
  /** Another Swig account than the user's allowance. */
  'wrong_swig',
  /** The wallet address is not the allowance's. */
  'wrong_wallet',
  /** Another role than the one approved. */
  'wrong_role',
  /** Not exactly one instruction inside SignV2. */
  'inner_count',
  /** An instruction inside SignV2 calls a program the role does not allow. */
  'inner_program',
  /** An instruction inside SignV2 names the device key or the Swig account itself. */
  'inner_names_device',

  // A payment
  /** The transfer is not a TransferChecked of the token program. */
  'not_transfer_checked',
  /** The tokens leave from an account other than the allowance's own for this token. */
  'wrong_source',
  /** Another token than the one approved. */
  'wrong_token',
  /** Decimals other than the token's. */
  'wrong_decimals',
  /** The tokens go to an account other than the approved contact's (or, for a swap, the allowance's own). */
  'wrong_recipient',
  /** The transfer's authority is not the allowance's wallet address. */
  'wrong_owner',
  /** Not exactly the approved amount. */
  'wrong_amount',

  // A swap
  /** The instruction is not one of Jupiter's v2 exact-in routes. */
  'not_a_route',
  /** The route's fixed accounts (the token programs, Jupiter's own program) are not what they must be. */
  'route_accounts',
  /** The route spends for someone other than the allowance's wallet address. */
  'wrong_route_authority',
  /** The route's output token is not the approved one. */
  'wrong_output_token',
  /** The route takes more than the approved input. */
  'input_too_high',
  /** The route's on-chain minimum is below the approved minimum. */
  'output_too_low',
  /** The route charges a platform fee or a positive-slippage fee. */
  'route_fee',

  // The simulated outcome (checkAllowanceOutcome)
  /** The observation was made for another wallet, or marks the allowance's accounts wrongly. */
  'not_observed_for_allowance',
  /** An account the outcome must be read from was not in the simulation. */
  'account_not_observed',
  /** Something of the allowance's moves that the approval does not cover, or rent moves. */
  'unexpected_movement',
  /** Something the allowance holds gets a new owner, delegate or close authority. */
  'authority_changed',
  /** An account of the allowance's closes. */
  'account_closed',
] as const;

export type AllowanceRefusal = (typeof ALLOWANCE_REFUSALS)[number];

export type AllowanceChecked<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: AllowanceRefusal };

export function passes<T>(value: T): AllowanceChecked<T> {
  return { ok: true, value };
}

export function refuse<T = never>(reason: AllowanceRefusal): AllowanceChecked<T> {
  return { ok: false, reason };
}
