/**
 * Every reason the checker can refuse a transaction for. A fixed list, so the
 * app can translate each one and logs can carry it as a code: a refusal never
 * holds free text, an address or an RPC's error message.
 */
export const REFUSAL_REASONS = [
  // Decoding (@voxsol/solana/decode)
  /** Not base64, too large, bytes left over, a broken header or an index out of range. */
  'malformed_transaction',
  /** A version other than legacy or v0. */
  'unsupported_version',
  /** The same address appears twice among the transaction's accounts. */
  'duplicate_account',
  /** A lookup table the transaction names could not be loaded. */
  'lookup_table_unavailable',
  /** The transaction reads past the end of a lookup table. */
  'lookup_index_out_of_range',
  /** An instruction's program comes from a lookup table, which the runtime forbids. */
  'program_from_lookup_table',

  // The allowlist (@voxsol/solana/check)
  /** A top-level instruction calls a program the checker does not know. */
  'program_not_allowed',
  /** A known program, but an instruction this action may not carry. */
  'instruction_not_allowed',
  /** Two limits or two prices, a limit above the maximum, or a price without a limit. */
  'compute_budget_invalid',

  // Signers and fee payer (@voxsol/solana/check)
  /** Someone other than the wallet or a counterparty allowed to pay is the fee payer. */
  'unexpected_fee_payer',
  /** The wallet is not among the transaction's required signers. */
  'wallet_not_signer',
  /** A required signer other than the wallet and the named counterparties. */
  'unexpected_signer',

  // After signing (@voxsol/solana/verify)
  /** The signed transaction's message differs from the checked one, or doesn't decode. */
  'signed_message_changed',
  /** The wallet's signature slot is still empty after signing. */
  'signature_missing',
  /** A signature slot other than the wallet's changed during signing. */
  'unexpected_signature',
  /** The wallet's slot doesn't hold the wallet's signature over the exact message. */
  'signature_invalid',
  /** confirmSignedTransaction was given something checkTransaction never passed. */
  'transaction_not_checked',

  // Simulation (@voxsol/solana/observe)
  /** The simulation reported an error (an expired blockhash, a failing instruction). */
  'simulation_failed',
  /** The RPC could not be reached, or its answer was incomplete or malformed. */
  'simulation_unavailable',
  /** The observation leaves out the wallet or an account the transaction can write. */
  'observation_incomplete',
  /** The RPC loaded different lookup-table addresses from the browser's loader. */
  'lookup_table_mismatch',
  /** Balances moved between the check's read and the simulation. Try again. */
  'state_changed',
  /** The simulation charged a fee other than the one the transaction implies. */
  'fee_mismatch',

  // Against the approval (@voxsol/solana/verify)
  /** One of the accounts the check relies on is named only by a lookup table. */
  'account_from_lookup_table',
  /** The approval itself is malformed: a bad address, an unknown token, a zero amount. */
  'invalid_approval',
  /** The tokens go somewhere other than the contact, or the contact's own token account. */
  'wrong_recipient',
  /** Another token than the one approved, or the registry's decimals not used. */
  'wrong_token',
  /** Not exactly the approved amount. */
  'wrong_amount',
  /** Something moves that the approval doesn't cover: a second transfer, another token. */
  'unexpected_movement',
  /** A swap takes more of the input than approved. */
  'input_too_high',
  /** A swap returns less than the approved minimum. */
  'output_too_low',
  /** The network fee, or fee and tips, exceed the cap. */
  'fee_too_high',
  /** A deposit to open a token account the user didn't hear, or a larger one. */
  'deposit_too_high',
  /** Something the user controls gets a new owner, delegate or close authority. */
  'authority_changed',
  /** An account of the user's closes (other than wrapped SOL unwrapped in a swap). */
  'account_closed',
  /** The wallet would spend into its last 0.005 SOL on something other than fees. */
  'sol_reserve',

  // Building a send (@voxsol/solana/send)
  /** A malformed request: a bad address or blockhash, a zero amount, SOL as a token. */
  'invalid_request',
  /** The recipient is the sender. */
  'recipient_is_sender',
  /** The recipient is a program, or a program's data. */
  'recipient_is_program',
  /** The recipient is a token account, not a wallet. */
  'recipient_is_token_account',
  /** The recipient is an account another program owns, not a wallet. */
  'recipient_not_wallet',
] as const;

export type RefusalReason = (typeof REFUSAL_REASONS)[number];

/** The checker's answer at each step: a value, or one reason from the fixed list. */
export type Checked<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: RefusalReason };

export function passes<T>(value: T): Checked<T> {
  return { ok: true, value };
}

export function refuse<T = never>(reason: RefusalReason): Checked<T> {
  return { ok: false, reason };
}

/** True for a string from REFUSAL_REASONS, such as one read back from a log. */
export function isRefusalReason(value: string): value is RefusalReason {
  return (REFUSAL_REASONS as readonly string[]).includes(value);
}
