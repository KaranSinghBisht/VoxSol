import { getAddressDecoder, getAddressEncoder, type Address } from '@solana/kit';
import { encodeActions, type SwigAction } from '@voxsol/allowance';
import type { RawAccount } from '@voxsol/solana/observe';

/**
 * Fixtures for the allowance tests: a Swig config account built with the
 * library's own action encoder and the account layout documented in
 * @voxsol/allowance's state.ts, plus small address and account helpers. No
 * byte here is hand-written without an explanation: the header and role
 * positions follow state.ts, and the action lists go through encodeActions.
 */

export const SYSTEM_PROGRAM = '11111111111111111111111111111111' as Address;

const addressEncoder = getAddressEncoder();
const addressDecoder = getAddressDecoder();

/** A made-up address from a single byte, repeated: valid base58, distinct per byte. */
export function addressOf(byte: number): Address {
  return addressDecoder.decode(new Uint8Array(32).fill(byte));
}

function u16(value: number): Uint8Array {
  return Uint8Array.of(value & 0xff, (value >> 8) & 0xff);
}

function u32(value: number): Uint8Array {
  return Uint8Array.of(
    value & 0xff,
    (value >> 8) & 0xff,
    (value >> 16) & 0xff,
    (value >> 24) & 0xff,
  );
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** One role as the config account stores it. */
export interface TestRole {
  readonly id: number;
  readonly authority: Address;
  readonly actions: readonly SwigAction[];
}

/** A raw account with sensible defaults, for discovery and balances reads. */
export function rawAccount(
  fields: Partial<Pick<RawAccount, 'lamports' | 'programOwner' | 'executable' | 'data'>> = {},
): RawAccount {
  return {
    lamports: fields.lamports ?? 1_000_000n,
    programOwner: fields.programOwner ?? SYSTEM_PROGRAM,
    executable: fields.executable ?? false,
    data: fields.data ?? new Uint8Array(),
  };
}

/**
 * A Swig config account's bytes: the 48-byte header (discriminator 1, the
 * 32-byte id at offset 2 when one is given, roleCount at 34, nextRoleId at
 * 36), then each role as a 16-byte position (authority type, authority
 * length, action count, padding, id, boundary), its 32-byte authority and
 * its encoded actions, then an optional rent claimer tail entry.
 * decodeSwigState does not return the id, so a test that binds a row to its
 * index writes the id here and discovery reads those same bytes.
 */
export function swigConfig(
  roles: readonly TestRole[],
  options: { readonly id?: Uint8Array; readonly rentClaimer?: Address } = {},
): Uint8Array {
  const header = new Uint8Array(48);
  header[0] = 1;
  if (options.id !== undefined) header.set(options.id, 2);
  header.set(u16(roles.length), 34);
  const nextRoleId = roles.length === 0 ? 0 : Math.max(...roles.map((role) => role.id)) + 1;
  header.set(u32(nextRoleId), 36);

  const parts: Uint8Array[] = [header];
  let cursor = 48;
  for (const role of roles) {
    const authority = new Uint8Array(addressEncoder.encode(role.authority));
    const actions = encodeActions(role.actions);
    const roleSize = 16 + authority.length + actions.length;
    const position = new Uint8Array(16);
    position.set(u16(1), 0); // authority type: Ed25519
    position.set(u16(authority.length), 2);
    position.set(u16(role.actions.length), 4);
    position.set(u32(role.id), 8);
    position.set(u32(cursor + roleSize - 48), 12); // boundary: end offset, less the header
    parts.push(position, authority, actions);
    cursor += roleSize;
  }
  if (options.rentClaimer !== undefined) {
    const value = new Uint8Array(addressEncoder.encode(options.rentClaimer));
    const tail = new Uint8Array(8 + value.length);
    tail[0] = 1; // TailKind.RentClaimer
    tail[1] = 1; // version
    tail.set(u16(value.length), 2);
    tail.set(value, 8);
    parts.push(tail);
  }
  return concat(parts);
}
