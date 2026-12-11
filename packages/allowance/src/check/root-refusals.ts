// Reasons a main-wallet allowance transaction can be refused. Fixed codes,
// like ALLOWANCE_REFUSALS: the app translates each one, and a log carries
// the code alone.

export const ROOT_REFUSALS = [
  /** The expected object is malformed: a bad address, a negative amount, a repeated account, an empty removal, or a rent claimer that collides with an account this transaction uses. */
  'invalid_expected',
  /** Two addresses the library can derive do not match (the wallet and its config, a token account and its mint). */
  'inconsistent_addresses',

  // The config account (checkRootStop, checkRootHome)
  /** Role 0 is in the list of roles to remove. The root is never removed. */
  'removes_root',
  /** The same role id appears twice in the list of roles to remove. */
  'duplicate_role',
  /** A role id to remove was not in the account before the transaction. */
  'role_not_present',
  /** A role the transaction claimed to remove is still there. */
  'role_remains',
  /** A role that was not named is gone. */
  'role_removed',
  /** A role is present that was not there before. */
  'unexpected_role',
  /** A role that should be unchanged differs in its key, programs, limits or counters. */
  'role_changed',
  /** The root key changed. */
  'root_changed',
  /** The rent claimer changed. */
  'rent_claimer_changed',
  /** The account's tail changed (an authorization lock, a second claimer). */
  'tail_changed',
  /** The next role id changed. Removal does not do that; adding a role does. */
  'next_id_changed',
  /** Discriminator, bump, id, wallet bump, padding, or the sub-account counter changed. */
  'header_changed',

  // The ledger (checkRootLedger)
  /** The fee payer is not the main wallet, or the observed wallet lamports are not that account's. */
  'fee_payer',
  /** More than one signature's base fee. A root transaction has one signer. */
  'extra_signature',
  /** The priority fee is over the approved most, or the main wallet lost more than that fee. */
  'fee_too_high',
  /** An account the check has to read was not in the observation. */
  'account_not_observed',
  /** Lamports arrived at or left an account the operation does not allow. */
  'unexpected_lamports',
  /** A token amount moved that the operation does not allow. */
  'unexpected_tokens',
  /** A stated amount (funding, a transfer, rent sent home) is not what happened. */
  'wrong_amount',
  /** A token account's owner, or a derived account's program, is not the one the plan named. */
  'wrong_owner',
  /** A token account's mint is not the one the plan named. */
  'wrong_mint',
  /** An account the user held changed owner, delegate, close authority or program. */
  'authority_changed',
  /** A token account the plan closes is still open. */
  'not_closed',
  /** The allowance's wallet address was left below its rent-exempt minimum. */
  'wallet_below_rent',
] as const;

export type RootRefusal = (typeof ROOT_REFUSALS)[number];

export type RootChecked<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: RootRefusal };

export function passes<T>(value: T): RootChecked<T> {
  return { ok: true, value };
}

export function refuse<T = never>(reason: RootRefusal): RootChecked<T> {
  return { ok: false, reason };
}
