// Account metas that carry their signer, so Kit's
// signTransactionMessageWithSigners finds every key that must sign.

import {
  AccountRole,
  type AccountSignerMeta,
  type Address,
  type Instruction,
  type InstructionWithSigners,
  type TransactionSigner,
} from '@solana/kit';

/** A Kit instruction whose signer accounts carry their signer objects. */
export type SwigInstructionWithSigners = Instruction & InstructionWithSigners;

export function signerMeta(signer: TransactionSigner, writable: boolean): AccountSignerMeta {
  return {
    address: signer.address,
    role: writable ? AccountRole.WRITABLE_SIGNER : AccountRole.READONLY_SIGNER,
    signer,
  };
}

export function writableMeta(address: Address) {
  return { address, role: AccountRole.WRITABLE } as const;
}

export function readonlyMeta(address: Address) {
  return { address, role: AccountRole.READONLY } as const;
}
