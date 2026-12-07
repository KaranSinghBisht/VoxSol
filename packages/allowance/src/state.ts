// Reads a Swig config account: the 48-byte header (state/src/swig.rs), then
// each role as a 16-byte position (authority_type u16, authority_length u16,
// num_actions u16, padding u16, id u32, boundary u32), the authority's bytes
// and its actions; then the tail (state/src/tail/mod.rs), a run of entries
// that each start with an 8-byte header (kind u8, version u8, value_len u16,
// payload [4]) and hold value_len bytes. The rent claimer is tail kind 1, a
// 32-byte address; kind 2 counts sub-accounts, 3 holds authorization locks,
// 4 a config seed prefix. VoxSol sets only the rent claimer.

import { getAddressDecoder, type Address } from '@solana/kit';

import { decodeActions, type DecodedAction } from './actions';
import { readU16, readU32 } from './bytes';
import { AuthorityType } from './program';

const HEADER_LENGTH = 48;
const POSITION_LENGTH = 16;
const TAIL_HEADER_LENGTH = 8;
const CONFIG_DISCRIMINATOR = 1;

export const TailKind = {
  RentClaimer: 1,
  ActiveSubAccountCount: 2,
  AuthorizationLocks: 3,
  ConfigSeedPrefix: 4,
} as const;

export interface SwigRole {
  readonly id: number;
  /** Swig's authority type: 1 is Ed25519, the only one VoxSol uses. */
  readonly authorityType: number;
  /** The Ed25519 public key, or null for other authority types. */
  readonly authority: Address | null;
  readonly actions: readonly DecodedAction[];
}

export interface SwigState {
  readonly roleCount: number;
  /** The id the next added role will get. */
  readonly nextRoleId: number;
  readonly roles: readonly SwigRole[];
  /** Where Swig sends rent it frees, once set (SetRentClaimerV1); otherwise null. */
  readonly rentClaimer: Address | null;
  /** The kind of every tail entry, in order, the rent claimer included. */
  readonly tailKinds: readonly number[];
}

const addressDecoder = getAddressDecoder();

function readRole(data: Uint8Array, start: number): [SwigRole, number] {
  const authorityType = readU16(data, start);
  const authorityLength = readU16(data, start + 2);
  const actionCount = readU16(data, start + 4);
  const id = readU32(data, start + 8);
  const end = HEADER_LENGTH + readU32(data, start + 12);
  const authorityStart = start + POSITION_LENGTH;
  const actionsStart = authorityStart + authorityLength;
  if (end > data.length || actionsStart > end || end <= start) {
    throw new RangeError('Malformed Swig role');
  }
  const ed25519 = authorityType === AuthorityType.Ed25519 && authorityLength === 32;
  const authority = ed25519
    ? addressDecoder.decode(data.subarray(authorityStart, authorityStart + 32))
    : null;
  const actions = decodeActions(data.subarray(actionsStart, end), actionCount);
  return [{ id, authorityType, authority, actions }, end];
}

interface Tail {
  readonly rentClaimer: Address | null;
  readonly kinds: readonly number[];
}

/** Walks the tail entries to the end of the account; anything that does not line up is refused. */
function readTail(data: Uint8Array, start: number): Tail {
  const kinds: number[] = [];
  let rentClaimer: Address | null = null;
  let cursor = start;
  while (cursor < data.length) {
    const kind = data[cursor] ?? 0;
    const valueLength = readU16(data, cursor + 2);
    const end = cursor + TAIL_HEADER_LENGTH + valueLength;
    if (end > data.length) {
      throw new RangeError('Malformed Swig tail');
    }
    if (kind === TailKind.RentClaimer) {
      if (valueLength !== 32 || rentClaimer !== null) {
        throw new RangeError('Malformed Swig rent claimer');
      }
      rentClaimer = addressDecoder.decode(data.subarray(cursor + TAIL_HEADER_LENGTH, end));
    }
    kinds.push(kind);
    cursor = end;
  }
  return { rentClaimer, kinds };
}

export function decodeSwigState(data: Uint8Array): SwigState {
  if (data.length < HEADER_LENGTH || data[0] !== CONFIG_DISCRIMINATOR) {
    throw new TypeError('Not a Swig config account');
  }
  const roleCount = readU16(data, 34);
  const nextRoleId = readU32(data, 36);
  const roles: SwigRole[] = [];
  let cursor = HEADER_LENGTH;
  for (let i = 0; i < roleCount; i += 1) {
    const [role, end] = readRole(data, cursor);
    roles.push(role);
    cursor = end;
  }
  const tail = readTail(data, cursor);
  return { roleCount, nextRoleId, roles, rentClaimer: tail.rentClaimer, tailKinds: tail.kinds };
}

/** The roles a key holds. A device key should hold exactly roles 1 and 2. */
export function rolesOf(state: SwigState, key: Address): readonly SwigRole[] {
  return state.roles.filter((role) => role.authority === key);
}
