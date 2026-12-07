// What every plan returns: unsigned Kit messages with no lifetime (the caller
// sets a fresh blockhash just before signing), who must sign each, its size,
// and a typed description of what it does. A preview reads the effects; the
// app never shows free text from here, and nothing here is a sentence.

import type { Address, TransactionMessage, TransactionMessageWithFeePayer } from '@solana/kit';

import type { SwigAction } from '../actions';

/** Solana's packet limit for a serialized transaction: 1,280 bytes less headers. */
export const TRANSACTION_SIZE_LIMIT = 1232;

/** An unsigned message with its fee payer and instructions; no lifetime yet. */
export type PlanMessage = TransactionMessage & TransactionMessageWithFeePayer;

/** The two keys that ever sign an allowance transaction. */
export type PlanSignerKind = 'main' | 'device';

/** The device key's two roles. */
export type AllowanceRoleKind = 'trade' | 'pay';

export type PlannedEffect =
  | {
      readonly kind: 'create_allowance';
      readonly config: Address;
      readonly wallet: Address;
      readonly root: Address;
    }
  | { readonly kind: 'set_rent_claimer'; readonly claimer: Address }
  | {
      readonly kind: 'open_token_account';
      readonly owner: Address;
      readonly mint: Address;
      readonly account: Address;
    }
  | {
      readonly kind: 'move_sol';
      readonly from: Address;
      readonly to: Address;
      readonly lamports: bigint;
    }
  | { readonly kind: 'wrap_sol'; readonly account: Address; readonly lamports: bigint }
  | { readonly kind: 'unwrap_sol'; readonly account: Address; readonly to: Address }
  | {
      readonly kind: 'close_token_account';
      readonly account: Address;
      readonly mint: Address;
      readonly rentTo: Address;
    }
  /** What a move home leaves in the allowance, and why. Always the last effect of a move home. */
  | { readonly kind: 'left_behind'; readonly items: readonly LeftBehind[] }
  | {
      readonly kind: 'move_token';
      readonly mint: Address;
      readonly from: Address;
      readonly to: Address;
      readonly amount: bigint;
    }
  | {
      readonly kind: 'add_role';
      readonly roleId: number;
      readonly role: AllowanceRoleKind;
      readonly key: Address;
      readonly actions: readonly SwigAction[];
    }
  | {
      readonly kind: 'rewrite_role';
      readonly roleId: number;
      readonly role: AllowanceRoleKind;
      readonly actions: readonly SwigAction[];
    }
  | {
      readonly kind: 'remove_role';
      readonly roleId: number;
      readonly by: PlanSignerKind;
      /** Where the role's rent goes: the rent claimer, or the payer if none is set. */
      readonly rentTo: Address;
    }
  | { readonly kind: 'replace_role_key'; readonly roleId: number; readonly key: Address }
  /** The role's key becomes the main wallet's: the device can no longer use it, and its counters stay readable. */
  | { readonly kind: 'park_role'; readonly roleId: number; readonly key: Address }
  | { readonly kind: 'check_role_key'; readonly roleId: number; readonly key: Address }
  | {
      readonly kind: 'swap';
      readonly roleId: number;
      readonly inputMint: Address;
      readonly outputMint: Address;
      readonly inAmount: bigint;
      readonly minOutAmount: bigint;
    }
  | {
      readonly kind: 'pay';
      readonly roleId: number;
      readonly mint: Address;
      readonly amount: bigint;
      /** The contact's wallet. */
      readonly contact: Address;
      /** The contact's associated token account for the mint, derived from the wallet. */
      readonly to: Address;
    };

export type LeftBehind =
  /** The Swig account and its rent: kept so the AI can be turned back on. Closing it is Swig's CloseSwigV1, not planned. */
  | {
      readonly what: 'swig_account';
      readonly account: Address;
      readonly reason: 'kept_for_the_allowance';
    }
  /** The wallet address keeps the rent-exempt minimum for an empty account. */
  | {
      readonly what: 'wallet_minimum';
      readonly account: Address;
      readonly reason: 'rent_exempt_minimum';
    }
  /** A token account emptied but not closed, because closing was not asked for: its rent stays. */
  | {
      readonly what: 'token_account';
      readonly account: Address;
      readonly mint: Address;
      readonly reason: 'kept_open';
    }
  /** Wrapped SOL, because unwrapping was not asked for. */
  | { readonly what: 'wrapped_sol'; readonly reason: 'not_asked' }
  /** Any token account the wallet address owns that the caller did not list. */
  | { readonly what: 'unlisted_tokens'; readonly owner: Address; readonly reason: 'not_listed' };

export interface PlannedTransaction {
  readonly message: PlanMessage;
  /** The one key that signs and pays the fee. */
  readonly signer: { readonly kind: PlanSignerKind; readonly address: Address };
  /** Serialized size in bytes, signatures included; never above 1,232. */
  readonly size: number;
  readonly effects: readonly PlannedEffect[];
}

export const PLAN_REFUSALS = [
  /** An input failed validation: a bad address, a zero or out-of-range amount. */
  'invalid_input',
  /** A transaction would be over 1,232 bytes. */
  'too_large',
  /** A transaction would load more than 64 accounts. */
  'too_many_accounts',
  /** Jupiter's build carries a setup instruction other than opening the allowance's own token accounts. */
  'setup_not_supported',
  /** Jupiter's build carries a cleanup or other instruction (unwrapping, a tip). */
  'extra_instructions',
  /** Jupiter's swap instruction is for a program the trade role does not allow. */
  'wrong_swap_program',
  /** Jupiter's swap asks for a signature from someone other than the allowance. */
  'unexpected_signer',
  /** The role to rewrite is not in the state read. */
  'role_not_found',
  /** The role to rewrite is not parked on the main wallet's key in the state read. */
  'role_not_parked',
  /** Nothing to do: no funds to move, or the float is already topped up. */
  'nothing_to_do',
] as const;

export type PlanRefusalCode = (typeof PLAN_REFUSALS)[number];

export interface PlanRefusal {
  readonly code: PlanRefusalCode;
  /** For too_large: the transaction's size. */
  readonly size?: number;
}

export type PlanResult<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly refusal: PlanRefusal };

export function planned<T>(value: T): PlanResult<T> {
  return { ok: true, value };
}

export function refused<T = never>(code: PlanRefusalCode, size?: number): PlanResult<T> {
  return { ok: false, refusal: size === undefined ? { code } : { code, size } };
}
