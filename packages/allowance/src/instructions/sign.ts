// SignV2: a role asks Swig to run instructions as the wallet address. The
// instructions travel inside Swig's own instruction data in a compact form
// (instructions/src/compact_instructions.rs): a count (u8), then for each one
// the program's index (u8), the number of accounts (u8), their indexes (u8
// each), the data length (u16) and the data. Indexes point into this SignV2
// instruction's account list, which starts with the config account, the
// wallet address and the signing key, then gains every account the inner
// instructions name. Swig signs for the wallet address itself, so it is
// never marked as a signer here.

import {
  downgradeRoleToNonSigner,
  mergeRoles,
  type AccountMeta,
  type AccountSignerMeta,
  type Address,
  type Instruction,
} from '@solana/kit';

import { concatBytes, u16, u32, u8 } from '../bytes';
import {
  readonlyMeta,
  signerMeta,
  writableMeta,
  type SignerInput,
  type SwigInstructionWithSigners,
} from '../meta';
import { SWIG_PROGRAM_ADDRESS, SwigInstruction } from '../program';

export interface SignInput {
  readonly swig: Address;
  readonly wallet: Address;
  readonly roleId: number;
  /** The role's key: the device key for roles 1 and 2. */
  readonly authority: SignerInput;
  /** What the wallet address should do: Jupiter's swap, a token transfer... */
  readonly inner: readonly Instruction[];
}

type Meta = AccountMeta | AccountSignerMeta;
const AUTHORITY_INDEX = 2;
const MAX_INDEX = 254;

class AccountList {
  readonly metas: Meta[] = [];
  readonly #index = new Map<Address, number>();

  constructor(private readonly wallet: Address) {}

  push(meta: Meta): number {
    if (this.metas.length >= MAX_INDEX) {
      throw new RangeError('Swig instructions name at most 254 accounts');
    }
    this.metas.push(meta);
    if (!this.#index.has(meta.address)) {
      this.#index.set(meta.address, this.metas.length - 1);
    }
    return this.metas.length - 1;
  }

  add(meta: Meta): number {
    // Swig's PDA signs through invoke_signed; an outer signer flag would
    // ask the transaction for a signature nobody can give.
    const role = meta.address === this.wallet ? downgradeRoleToNonSigner(meta.role) : meta.role;
    const plain: Meta = role === meta.role ? meta : { address: meta.address, role };
    const at = this.#index.get(meta.address);
    if (at === undefined) {
      return this.push(plain);
    }
    const existing = this.metas[at];
    if (existing !== undefined && existing.role !== mergeRoles(existing.role, role)) {
      this.metas[at] = { ...existing, ...plain, role: mergeRoles(existing.role, role) };
    }
    return at;
  }
}

function compact(list: AccountList, inner: readonly Instruction[]): Uint8Array {
  if (inner.length === 0 || inner.length > 255) {
    throw new RangeError('SignV2 carries between 1 and 255 instructions');
  }
  const parts: ArrayLike<number>[] = [u8(inner.length)];
  for (const ix of inner) {
    const programIndex = list.push(readonlyMeta(ix.programAddress));
    const indexes = (ix.accounts ?? []).map((meta) => {
      if ('lookupTableAddress' in meta) {
        throw new TypeError('Inner instructions must name accounts directly');
      }
      return list.add(meta);
    });
    const data = ix.data ?? new Uint8Array(0);
    parts.push(u8(programIndex), u8(indexes.length), Uint8Array.from(indexes));
    parts.push(u16(data.length), data);
  }
  return concatBytes(parts);
}

/**
 * Layout from program/src/actions/sign_v2.rs: discriminator u16,
 * instruction_payload_len u16, role_id u32, then the compact instructions and
 * the authority payload (one byte for Ed25519: the signer's index).
 */
export function getSignInstruction(input: SignInput): SwigInstructionWithSigners {
  const list = new AccountList(input.wallet);
  list.push(writableMeta(input.swig));
  list.push(writableMeta(input.wallet));
  list.push(signerMeta(input.authority, false));
  const payload = compact(list, input.inner);
  if (payload.length > 0xffff) {
    throw new RangeError('SignV2 payload too large');
  }
  const data = concatBytes([
    u16(SwigInstruction.SignV2),
    u16(payload.length),
    u32(input.roleId),
    payload,
    u8(AUTHORITY_INDEX),
  ]);
  return { programAddress: SWIG_PROGRAM_ADDRESS, accounts: list.metas, data };
}

export type RoleKeyCheckInput = Omit<SignInput, 'inner'>;

/**
 * SignV2 with no instructions inside: Swig authenticates the role (its key
 * must sign) and runs nothing. It fails with PermissionDenied (3005) if the
 * role's key is not `authority`, and with 12 if the role is gone, so it works
 * as an on-chain check that a role is still held by a given key. The refill
 * uses it to check, in the transaction that rewrites a parked role, that the
 * role is still parked.
 */
export function getRoleKeyCheckInstruction(input: RoleKeyCheckInput): SwigInstructionWithSigners {
  const data = concatBytes([
    u16(SwigInstruction.SignV2),
    u16(1),
    u32(input.roleId),
    u8(0),
    u8(AUTHORITY_INDEX),
  ]);
  return {
    programAddress: SWIG_PROGRAM_ADDRESS,
    accounts: [
      writableMeta(input.swig),
      writableMeta(input.wallet),
      signerMeta(input.authority, false),
    ],
    data,
  };
}
