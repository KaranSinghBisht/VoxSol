// Account metas for the builders. A signer can be given as a Kit signer, so
// signTransactionMessageWithSigners finds every key that must sign (what the
// tests do), or as a bare public key (what the plans do: they hold no key, and
// the caller attaches its signers later with addSignersToTransactionMessage).

import {
  AccountRole,
  type AccountMeta,
  type AccountSignerMeta,
  type Address,
  type Instruction,
  type InstructionWithSigners,
  type TransactionSigner,
} from '@solana/kit';

/** A Kit instruction whose signer accounts may carry their signer objects. */
export type SwigInstructionWithSigners = Instruction & InstructionWithSigners;

/** A key that must sign: a Kit signer, or only its public key. */
export type SignerInput = Address | TransactionSigner;

export function signerMeta(
  signer: SignerInput,
  writable: boolean,
): AccountMeta | AccountSignerMeta {
  const role = writable ? AccountRole.WRITABLE_SIGNER : AccountRole.READONLY_SIGNER;
  return typeof signer === 'string'
    ? { address: signer, role }
    : { address: signer.address, role, signer };
}

export function writableMeta(address: Address) {
  return { address, role: AccountRole.WRITABLE } as const;
}

export function readonlyMeta(address: Address) {
  return { address, role: AccountRole.READONLY } as const;
}
