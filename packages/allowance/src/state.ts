// Reads a Swig config account: the 48-byte header (state/src/swig.rs), then
// each role as a 16-byte position (authority_type u16, authority_length u16,
// num_actions u16, padding u16, id u32, boundary u32), the authority's bytes
// and its actions. Anything after the last role (authorization locks) is
// ignored: VoxSol does not use them.

import { getAddressDecoder, type Address } from '@solana/kit';

import { decodeActions, type DecodedAction } from './actions';
import { readU16, readU32 } from './bytes';
import { AuthorityType } from './program';

const HEADER_LENGTH = 48;
const POSITION_LENGTH = 16;
const CONFIG_DISCRIMINATOR = 1;

export interface SwigRole {
  readonly id: number;
  /** The Ed25519 public key, or null for other authority types. */
  readonly authority: Address | null;
  readonly actions: readonly DecodedAction[];
}

export interface SwigState {
  readonly roleCount: number;
  /** The id the next added role will get. */
  readonly nextRoleId: number;
  readonly roles: readonly SwigRole[];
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
  if (end > data.length || actionsStart > end) {
    throw new RangeError('Malformed Swig role');
  }
  const authority =
    authorityType === AuthorityType.Ed25519
      ? addressDecoder.decode(data.subarray(authorityStart, authorityStart + 32))
      : null;
  const actions = decodeActions(data.subarray(actionsStart, end), actionCount);
  return [{ id, authority, actions }, end];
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
  return { roleCount, nextRoleId, roles };
}

/** The roles a key holds. A device key should hold exactly roles 1 and 2. */
export function rolesOf(state: SwigState, key: Address): readonly SwigRole[] {
  return state.roles.filter((role) => role.authority === key);
}
