// Little-endian byte writing for Swig's fixed-layout instruction data. Swig
// reads its arguments as packed C structs, so every width here matches a Rust
// field in anagrambuild/swig-wallet (program/src/actions and state/src/action).

import { getAddressEncoder, type Address } from '@solana/kit';

const addressEncoder = getAddressEncoder();

export function u8(value: number): Uint8Array {
  return uintBytes(BigInt(value), 1);
}

export function u16(value: number): Uint8Array {
  return uintBytes(BigInt(value), 2);
}

export function u32(value: number): Uint8Array {
  return uintBytes(BigInt(value), 4);
}

export function u64(value: bigint): Uint8Array {
  return uintBytes(value, 8);
}

export function addressBytes(value: Address): Uint8Array {
  return new Uint8Array(addressEncoder.encode(value));
}

export function concatBytes(parts: readonly ArrayLike<number>[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function uintBytes(value: bigint, width: number): Uint8Array {
  const max = (1n << BigInt(width * 8)) - 1n;
  if (value < 0n || value > max) {
    throw new RangeError(`Value out of range for a ${String(width * 8)}-bit field`);
  }
  const out = new Uint8Array(width);
  let rest = value;
  for (let i = 0; i < width; i += 1) {
    out[i] = Number(rest & 0xffn);
    rest >>= 8n;
  }
  return out;
}

export function readU16(data: Uint8Array, at: number): number {
  return Number(readUint(data, at, 2));
}

export function readU32(data: Uint8Array, at: number): number {
  return Number(readUint(data, at, 4));
}

export function readU64(data: Uint8Array, at: number): bigint {
  return readUint(data, at, 8);
}

function readUint(data: Uint8Array, at: number, width: number): bigint {
  if (at < 0 || at + width > data.length) {
    throw new RangeError('Read past the end of the account data');
  }
  let value = 0n;
  for (let i = width - 1; i >= 0; i -= 1) {
    value = (value << 8n) | BigInt(data[at + i] ?? 0);
  }
  return value;
}
