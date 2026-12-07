// SetRentClaimerV1 (program/src/actions/set_rent_claimer_v1.rs): names the
// account that receives rent Swig frees, such as a removed role's bytes.
// Without one, freed rent goes to whoever pays the removing transaction, so a
// device key that removes its own roles keeps their rent.
//
// It can be set once and never changed (RentClaimerAlreadySet), and from
// then on every RemoveAuthorityV1 must pass the claimer as a writable account
// (getRemoveRoleInstruction's `rentClaimer`), and CloseTokenAccountV1 must
// send rent there. The claimer may not be the config or the wallet address.
//
// Layout: discriminator u16, padding [2], role_id u32, rent_claimer [32];
// then the authority payload. Accounts: config (W), payer (WS), system
// program, acting key (RS, index 3). Needs All or CloseSwigAuthority.

import type { Address, TransactionSigner } from '@solana/kit';

import { addressBytes, concatBytes, u16, u32, u8 } from '../bytes';
import { readonlyMeta, signerMeta, writableMeta, type SwigInstructionWithSigners } from '../meta';
import { SWIG_PROGRAM_ADDRESS, SwigInstruction, SYSTEM_PROGRAM_ADDRESS } from '../program';

export interface SetRentClaimerInput {
  readonly swig: Address;
  /** Pays for the config account's growth (40 bytes). */
  readonly payer: TransactionSigner;
  readonly actingRoleId: number;
  readonly actingAuthority: TransactionSigner;
  /** VoxSol sets the main wallet. */
  readonly rentClaimer: Address;
}

export function getSetRentClaimerInstruction(
  input: SetRentClaimerInput,
): SwigInstructionWithSigners {
  const data = concatBytes([
    u16(SwigInstruction.SetRentClaimerV1),
    new Uint8Array(2),
    u32(input.actingRoleId),
    addressBytes(input.rentClaimer),
    u8(3),
  ]);
  return {
    programAddress: SWIG_PROGRAM_ADDRESS,
    accounts: [
      writableMeta(input.swig),
      signerMeta(input.payer, true),
      readonlyMeta(SYSTEM_PROGRAM_ADDRESS),
      signerMeta(input.actingAuthority, false),
    ],
    data,
  };
}
