// decodeSignV2: a compiled transaction's Swig SignV2 instruction, opened up
// into the instructions Swig will run as the wallet address. Layout from
// program/src/actions/sign_v2.rs: discriminator u16 (11),
// instruction_payload_len u16, role_id u32, the compact instructions
// (instructions/src/compact_instructions.rs: a count u8, then per
// instruction the program's index u8, an account count u8, the indexes u8
// each, a data length u16 and the data), then the authority payload, which
// for an Ed25519 role is one byte: the index of the signing key.
//
// Indexes point into the SignV2 instruction's own account list. Swig makes
// each inner account a signer if it is the wallet address or a signer of the
// transaction, and writable if it is writable in the transaction
// (InstructionIterator in instructions/src/lib.rs); so does this decoder.
// Anything that does not parse exactly, to the last byte, is refused.

import type { Address } from '@solana/kit';
import type { AccountRef, DecodedInstruction } from '@voxsol/solana/decode';

import { readU16, readU32 } from '../bytes';
import { SWIG_PROGRAM_ADDRESS, SwigInstruction } from '../program';
import { passes, refuse, type AllowanceChecked } from './refusals';

export interface DecodedSignV2 {
  readonly roleId: number;
  /** Account 0: the Swig config account. */
  readonly config: Address;
  /** Account 1: the wallet address Swig signs for. */
  readonly wallet: Address;
  /** The account the authority payload names: the key Swig authenticates. */
  readonly authority: Address;
  /** What Swig will run, with accounts resolved as Swig resolves them. */
  readonly inner: readonly DecodedInstruction[];
}

const HEADER_LENGTH = 8;
const ED25519_PAYLOAD_LENGTH = 1;

interface Cursor {
  readonly data: Uint8Array;
  at: number;
  readonly end: number;
}

function take(cursor: Cursor, length: number): Uint8Array | null {
  if (cursor.at + length > cursor.end) {
    return null;
  }
  const out = cursor.data.subarray(cursor.at, cursor.at + length);
  cursor.at += length;
  return out;
}

function innerAccount(accounts: readonly AccountRef[], index: number, wallet: Address) {
  const outer = accounts[index];
  if (outer === undefined) {
    return null;
  }
  const signer = outer.signer || outer.address === wallet;
  return { address: outer.address, signer, writable: outer.writable };
}

function readInner(
  cursor: Cursor,
  accounts: readonly AccountRef[],
  wallet: Address,
): DecodedInstruction | null {
  const head = take(cursor, 2);
  const program = accounts[head?.[0] ?? accounts.length];
  const indexes = take(cursor, head?.[1] ?? 0);
  const length = take(cursor, 2);
  if (head === null || program === undefined || indexes === null || length === null) {
    return null;
  }
  const data = take(cursor, readU16(length, 0));
  const resolved = Array.from(indexes, (index) => innerAccount(accounts, index, wallet));
  if (data === null || resolved.some((a) => a === null)) {
    return null;
  }
  return {
    programAddress: program.address,
    accounts: resolved.filter((a) => a !== null),
    data: Uint8Array.from(data),
  };
}

function readCompact(payload: Cursor, accounts: readonly AccountRef[], wallet: Address) {
  const count = take(payload, 1);
  if (count === null) {
    return null;
  }
  const inner: DecodedInstruction[] = [];
  for (let i = 0; i < (count[0] ?? 0); i += 1) {
    const ix = readInner(payload, accounts, wallet);
    if (ix === null) {
      return null;
    }
    inner.push(ix);
  }
  return payload.at === payload.end ? inner : null;
}

/** Opens a Swig SignV2 instruction. Refuses any other instruction, and any byte out of place. */
export function decodeSignV2(instruction: DecodedInstruction): AllowanceChecked<DecodedSignV2> {
  const { data, accounts } = instruction;
  const isSign =
    instruction.programAddress === SWIG_PROGRAM_ADDRESS &&
    data.length >= 2 &&
    readU16(data, 0) === SwigInstruction.SignV2;
  if (!isSign) {
    return refuse('not_sign_v2');
  }
  if (data.length < HEADER_LENGTH) {
    return refuse('malformed_sign_v2');
  }
  const payloadEnd = HEADER_LENGTH + readU16(data, 2);
  const config = accounts[0];
  const wallet = accounts[1];
  const authority = accounts[data[payloadEnd] ?? accounts.length];
  const exact = payloadEnd + ED25519_PAYLOAD_LENGTH === data.length;
  if (!exact || config === undefined || wallet === undefined || authority === undefined) {
    return refuse('malformed_sign_v2');
  }
  const cursor: Cursor = { data, at: HEADER_LENGTH, end: payloadEnd };
  const inner = readCompact(cursor, accounts, wallet.address);
  if (inner === null || !authority.signer) {
    return refuse('malformed_sign_v2');
  }
  return passes({
    roleId: readU32(data, 4),
    config: config.address,
    wallet: wallet.address,
    authority: authority.address,
    inner,
  });
}
