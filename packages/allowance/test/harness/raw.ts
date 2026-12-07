// Swig instructions VoxSol never sends, encoded only so the tests can show the
// device key being refused them. Layouts from program/src/actions.

import { AccountRole, type Address, type Instruction } from '@solana/kit';
import { TOKEN_PROGRAM_ADDRESS } from '@solana-program/token';

import { SWIG_PROGRAM_ADDRESS, SwigInstruction } from '../../src';
import { addressBytes, concatBytes, u16, u32, u64, u8 } from '../../src/bytes';

const SYSTEM = '11111111111111111111111111111111' as Address;

export interface RawTarget {
  readonly config: Address;
  readonly wallet: Address;
  readonly roleId: number;
  /** The signing key, which also receives anything the instruction pays out. */
  readonly signer: Address;
}

/** CloseSwigV1: discriminator u16, padding [2], role_id u32; payload: signer index 4. */
export function closeSwig(t: RawTarget): Instruction {
  return {
    programAddress: SWIG_PROGRAM_ADDRESS,
    accounts: [
      { address: t.config, role: AccountRole.WRITABLE },
      { address: t.wallet, role: AccountRole.WRITABLE },
      { address: t.signer, role: AccountRole.WRITABLE_SIGNER },
      { address: SYSTEM, role: AccountRole.READONLY },
    ],
    data: concatBytes([u16(SwigInstruction.CloseSwigV1), new Uint8Array(2), u32(t.roleId), u8(2)]),
  };
}

/**
 * CloseTokenAccountV1: discriminator u16, token_account_offset u16, role_id
 * u32; payload: signer index. Accounts: config, wallet, rent destination,
 * token program, the token account, the signer.
 */
export function closeTokenAccount(t: RawTarget, tokenAccount: Address): Instruction {
  return {
    programAddress: SWIG_PROGRAM_ADDRESS,
    accounts: [
      { address: t.config, role: AccountRole.WRITABLE },
      { address: t.wallet, role: AccountRole.WRITABLE },
      { address: t.signer, role: AccountRole.WRITABLE },
      { address: TOKEN_PROGRAM_ADDRESS, role: AccountRole.READONLY },
      { address: tokenAccount, role: AccountRole.WRITABLE },
      { address: t.signer, role: AccountRole.READONLY_SIGNER },
    ],
    data: concatBytes([u16(SwigInstruction.CloseTokenAccountV1), u16(4), u32(t.roleId), u8(5)]),
  };
}

/**
 * AddAuthorizationLockV1: discriminator u16, padding [2], acting_role_id
 * u32, asset_account [32], mint [32], amount u64, expiry_slot u64; payload:
 * signer index. Accounts: config (W), wallet, payer (WS), system program,
 * asset account, signer.
 */
export function addAuthorizationLock(
  t: RawTarget,
  asset: Address,
  mint: Address,
  amount: bigint,
  expirySlot: bigint,
): Instruction {
  return {
    programAddress: SWIG_PROGRAM_ADDRESS,
    accounts: [
      { address: t.config, role: AccountRole.WRITABLE },
      { address: t.wallet, role: AccountRole.READONLY },
      { address: t.signer, role: AccountRole.WRITABLE_SIGNER },
      { address: SYSTEM, role: AccountRole.READONLY },
      { address: asset, role: AccountRole.READONLY },
    ],
    data: concatBytes([
      u16(SwigInstruction.AddAuthorizationLockV1),
      new Uint8Array(2),
      u32(t.roleId),
      addressBytes(asset),
      addressBytes(mint),
      u64(amount),
      u64(expirySlot),
      u8(2),
    ]),
  };
}

export const UpdateOperation = { AddActions: 1, RemoveByType: 2, RemoveByIndex: 3 } as const;

/**
 * UpdateAuthorityV1 in its newer format (num_actions 0, the first payload
 * byte names the operation): discriminator u16, payload length u16,
 * num_actions u8 (0), padding [3], acting_role_id u32, target_role_id u32;
 * then the operation byte and its payload, and the signer index. Accounts:
 * config (W), payer (WS), system program, signer (RS).
 */
export function updateRole(
  t: RawTarget & { readonly targetRoleId: number },
  operation: number,
  payload: Uint8Array,
): Instruction {
  return {
    programAddress: SWIG_PROGRAM_ADDRESS,
    accounts: [
      { address: t.config, role: AccountRole.WRITABLE },
      { address: t.signer, role: AccountRole.WRITABLE_SIGNER },
      { address: SYSTEM, role: AccountRole.READONLY },
      { address: t.signer, role: AccountRole.READONLY_SIGNER },
    ],
    data: concatBytes([
      u16(SwigInstruction.UpdateAuthorityV1),
      u16(1 + payload.length),
      u8(0),
      new Uint8Array(3),
      u32(t.roleId),
      u32(t.targetRoleId),
      u8(operation),
      payload,
      u8(3),
    ]),
  };
}
