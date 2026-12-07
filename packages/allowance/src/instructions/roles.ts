// AddAuthorityV1 and RemoveAuthorityV1: give a key a role, or take one away.
// Both are authorised by an existing role (the acting role) whose key signs;
// adding or removing someone else's role needs `All` or `ManageAuthority`.
// The Ed25519 authority payload is one byte: the index, in this instruction's
// account list, of the acting key's signer account.

import type { Address, TransactionSigner } from '@solana/kit';

import { encodeActions, type SwigAction } from '../actions';
import { addressBytes, concatBytes, u16, u32, u8 } from '../bytes';
import { readonlyMeta, signerMeta, writableMeta, type SwigInstructionWithSigners } from '../meta';
import {
  AuthorityType,
  ED25519_AUTHORITY_LENGTH,
  SWIG_PROGRAM_ADDRESS,
  SwigInstruction,
  SYSTEM_PROGRAM_ADDRESS,
} from '../program';

export interface ActingRole {
  /** The config account. */
  readonly swig: Address;
  /** Pays for the config account's growth. */
  readonly payer: TransactionSigner;
  /** The role whose permission authorises this change. 0 is the root. */
  readonly actingRoleId: number;
  /** The acting role's key, which signs. */
  readonly actingAuthority: TransactionSigner;
}

// Accounts: config (W), payer (WS), system program, acting authority (RS).
const AUTHORITY_INDEX = 3;

function baseAccounts(input: ActingRole) {
  return [
    writableMeta(input.swig),
    signerMeta(input.payer, true),
    readonlyMeta(SYSTEM_PROGRAM_ADDRESS),
    signerMeta(input.actingAuthority, false),
  ];
}

export interface AddRoleInput extends ActingRole {
  /** The new role's Ed25519 public key. */
  readonly authority: Address;
  readonly actions: readonly SwigAction[];
}

/**
 * Layout from program/src/actions/add_authority_v1.rs: discriminator u16,
 * new_authority_data_len u16, actions_data_len u16, new_authority_type u16,
 * num_actions u8, padding [3], acting_role_id u32; then the key, the actions
 * and the authority payload.
 */
export function getAddRoleInstruction(input: AddRoleInput): SwigInstructionWithSigners {
  const actions = encodeActions(input.actions);
  const data = concatBytes([
    u16(SwigInstruction.AddAuthorityV1),
    u16(ED25519_AUTHORITY_LENGTH),
    u16(actions.length),
    u16(AuthorityType.Ed25519),
    u8(input.actions.length),
    new Uint8Array(3),
    u32(input.actingRoleId),
    addressBytes(input.authority),
    actions,
    u8(AUTHORITY_INDEX),
  ]);
  return { programAddress: SWIG_PROGRAM_ADDRESS, accounts: baseAccounts(input), data };
}

export interface UpdateRoleInput extends ActingRole {
  readonly roleId: number;
  /** The role's whole new action list: Swig's ReplaceAll. */
  readonly actions: readonly SwigAction[];
}

/**
 * UpdateAuthorityV1 in its original format, which always replaces every
 * action (program/src/actions/update_authority_v1.rs): discriminator u16,
 * actions_data_len u16, num_actions u8 (non-zero), padding [3],
 * acting_role_id u32, authority_to_update_id u32; then the actions and the
 * authority payload. This is how the root refills a spent total.
 */
export function getUpdateRoleInstruction(input: UpdateRoleInput): SwigInstructionWithSigners {
  const actions = encodeActions(input.actions);
  const data = concatBytes([
    u16(SwigInstruction.UpdateAuthorityV1),
    u16(actions.length),
    u8(input.actions.length),
    new Uint8Array(3),
    u32(input.actingRoleId),
    u32(input.roleId),
    actions,
    u8(AUTHORITY_INDEX),
  ]);
  return { programAddress: SWIG_PROGRAM_ADDRESS, accounts: baseAccounts(input), data };
}

export interface ReplaceKeyInput {
  readonly swig: Address;
  /** The role allowed to rotate keys: the root (0) in VoxSol. */
  readonly actingRoleId: number;
  readonly actingAuthority: TransactionSigner;
  readonly roleId: number;
  /** The new device's Ed25519 public key. */
  readonly authority: Address;
}

/**
 * ReplaceAuthorityV1 (program/src/actions/replace_authority_v1.rs): swaps the
 * key of an existing role and keeps its actions and their counters. Layout:
 * discriminator u16, padding [2], acting_role_id u32, target_role_id u32,
 * new_authority_len u16, padding [2]; then the new key and the authority
 * payload. Accounts: the config (W) and the acting key (RS, index 1). The
 * config does not change size, so no payer is needed.
 */
export function getReplaceRoleKeyInstruction(input: ReplaceKeyInput): SwigInstructionWithSigners {
  const data = concatBytes([
    u16(SwigInstruction.ReplaceAuthorityV1),
    new Uint8Array(2),
    u32(input.actingRoleId),
    u32(input.roleId),
    u16(ED25519_AUTHORITY_LENGTH),
    new Uint8Array(2),
    addressBytes(input.authority),
    u8(1),
  ]);
  return {
    programAddress: SWIG_PROGRAM_ADDRESS,
    accounts: [writableMeta(input.swig), signerMeta(input.actingAuthority, false)],
    data,
  };
}

export interface RemoveRoleInput extends ActingRole {
  readonly roleId: number;
  /**
   * The Swig's rent claimer, once one is set (SetRentClaimerV1). The freed
   * rent goes there and the program refuses the removal without it. With no
   * claimer set, leave this out: the rent goes to the payer.
   */
  readonly rentClaimer?: Address;
}

/**
 * Layout from program/src/actions/remove_authority_v1.rs: discriminator u16,
 * authority_payload_len u16, padding [u16; 2], acting_role_id u32,
 * authority_to_remove_id u32; then the authority payload. The rent claimer,
 * if any, follows the acting key as a writable account.
 */
export function getRemoveRoleInstruction(input: RemoveRoleInput): SwigInstructionWithSigners {
  const data = concatBytes([
    u16(SwigInstruction.RemoveAuthorityV1),
    u16(1),
    new Uint8Array(4),
    u32(input.actingRoleId),
    u32(input.roleId),
    u8(AUTHORITY_INDEX),
  ]);
  const claimer = input.rentClaimer === undefined ? [] : [writableMeta(input.rentClaimer)];
  return {
    programAddress: SWIG_PROGRAM_ADDRESS,
    accounts: [...baseAccounts(input), ...claimer],
    data,
  };
}
