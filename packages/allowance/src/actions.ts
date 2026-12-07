// Swig permissions ("actions") as typed values, and their byte layout. Each
// action is an 8-byte header (permission u16, data length u16, boundary u32,
// the end offset of this action inside the role's action list) followed by
// the packed struct from state/src/action/*.rs. Field orders differ between
// actions (SolRecurringLimit puts last_reset before current_amount,
// TokenRecurringLimit after), so each layout is written out by hand.

import { getAddressDecoder, type Address } from '@solana/kit';

import { addressBytes, concatBytes, readU16, readU32, readU64, u16, u32, u64 } from './bytes';

export const Permission = {
  SolLimit: 1,
  SolRecurringLimit: 2,
  Program: 3,
  TokenLimit: 5,
  TokenRecurringLimit: 6,
  All: 7,
  ManageAuthority: 8,
  ProgramAll: 13,
  TokenRecurringDestinationLimit: 19,
  CloseSwigAuthority: 20,
} as const;

export type SwigAction =
  | { readonly kind: 'all' }
  | { readonly kind: 'manageAuthority' }
  | { readonly kind: 'programAll' }
  | { readonly kind: 'closeSwigAuthority' }
  | { readonly kind: 'program'; readonly programId: Address }
  | { readonly kind: 'solLimit'; readonly amount: bigint }
  | { readonly kind: 'solRecurringLimit'; readonly amount: bigint; readonly window: bigint }
  | { readonly kind: 'tokenLimit'; readonly mint: Address; readonly amount: bigint }
  | {
      readonly kind: 'tokenRecurringLimit';
      readonly mint: Address;
      readonly amount: bigint;
      readonly window: bigint;
    }
  | {
      readonly kind: 'tokenRecurringDestinationLimit';
      readonly mint: Address;
      readonly destination: Address;
      readonly amount: bigint;
      readonly window: bigint;
    };

const HEADER_LENGTH = 8;
const ZERO = 0n;

function body(action: SwigAction): [number, Uint8Array] {
  switch (action.kind) {
    case 'all':
      return [Permission.All, new Uint8Array(0)];
    case 'manageAuthority':
      return [Permission.ManageAuthority, new Uint8Array(0)];
    case 'programAll':
      return [Permission.ProgramAll, new Uint8Array(0)];
    case 'closeSwigAuthority':
      return [Permission.CloseSwigAuthority, new Uint8Array(0)];
    case 'program':
      return [Permission.Program, addressBytes(action.programId)];
    case 'solLimit':
      return [Permission.SolLimit, u64(action.amount)];
    case 'solRecurringLimit':
      // recurring_amount, window, last_reset (0), current_amount (= recurring)
      return [
        Permission.SolRecurringLimit,
        concatBytes([u64(action.amount), u64(action.window), u64(ZERO), u64(action.amount)]),
      ];
    case 'tokenLimit':
      return [Permission.TokenLimit, concatBytes([addressBytes(action.mint), u64(action.amount)])];
    case 'tokenRecurringLimit':
      // token_mint, window, limit, current (= limit), last_reset (0)
      return [Permission.TokenRecurringLimit, tokenRecurringBody(action)];
    case 'tokenRecurringDestinationLimit':
      // token_mint, destination, recurring_amount, window, last_reset (0), current_amount
      return [Permission.TokenRecurringDestinationLimit, destinationBody(action)];
  }
}

function tokenRecurringBody(action: Extract<SwigAction, { kind: 'tokenRecurringLimit' }>) {
  const { mint, window, amount } = action;
  return concatBytes([addressBytes(mint), u64(window), u64(amount), u64(amount), u64(ZERO)]);
}

function destinationBody(action: Extract<SwigAction, { kind: 'tokenRecurringDestinationLimit' }>) {
  const { mint, destination, amount, window } = action;
  return concatBytes([
    addressBytes(mint),
    addressBytes(destination),
    u64(amount),
    u64(window),
    u64(ZERO),
    u64(amount),
  ]);
}

/** Encodes a role's action list exactly as AddAuthorityV1 and CreateV1 expect it. */
export function encodeActions(actions: readonly SwigAction[]): Uint8Array {
  if (actions.length === 0 || actions.length > 255) {
    throw new RangeError('A role needs between 1 and 255 actions');
  }
  const parts: Uint8Array[] = [];
  let offset = 0;
  for (const action of actions) {
    const [permission, data] = body(action);
    offset += HEADER_LENGTH + data.length;
    parts.push(u16(permission), u16(data.length), u32(offset), data);
  }
  return concatBytes(parts);
}

/** A limit as stored on-chain, with the counters the program keeps. */
export type DecodedAction =
  | {
      readonly kind: 'tokenRecurringLimit';
      readonly mint: Address;
      readonly window: bigint;
      readonly limit: bigint;
      readonly current: bigint;
      readonly lastReset: bigint;
    }
  | { readonly kind: 'tokenLimit'; readonly mint: Address; readonly remaining: bigint }
  | {
      readonly kind: 'solRecurringLimit';
      readonly window: bigint;
      readonly limit: bigint;
      readonly current: bigint;
      readonly lastReset: bigint;
    }
  | { readonly kind: 'solLimit'; readonly remaining: bigint }
  | {
      readonly kind: 'tokenRecurringDestinationLimit';
      readonly mint: Address;
      readonly destination: Address;
      readonly window: bigint;
      readonly limit: bigint;
      readonly current: bigint;
      readonly lastReset: bigint;
    }
  | { readonly kind: 'program'; readonly programId: Address }
  | { readonly kind: 'other'; readonly permission: number };

const addressDecoder = getAddressDecoder();

function readAddress(data: Uint8Array, at: number): Address {
  return addressDecoder.decode(data.subarray(at, at + 32));
}

function decodeBody(permission: number, d: Uint8Array): DecodedAction {
  switch (permission) {
    case Permission.TokenRecurringLimit:
      return {
        kind: 'tokenRecurringLimit',
        mint: readAddress(d, 0),
        window: readU64(d, 32),
        limit: readU64(d, 40),
        current: readU64(d, 48),
        lastReset: readU64(d, 56),
      };
    case Permission.TokenLimit:
      return { kind: 'tokenLimit', mint: readAddress(d, 0), remaining: readU64(d, 32) };
    case Permission.SolRecurringLimit:
      return {
        kind: 'solRecurringLimit',
        limit: readU64(d, 0),
        window: readU64(d, 8),
        lastReset: readU64(d, 16),
        current: readU64(d, 24),
      };
    case Permission.SolLimit:
      return { kind: 'solLimit', remaining: readU64(d, 0) };
    case Permission.TokenRecurringDestinationLimit:
      return {
        kind: 'tokenRecurringDestinationLimit',
        mint: readAddress(d, 0),
        destination: readAddress(d, 32),
        limit: readU64(d, 64),
        window: readU64(d, 72),
        lastReset: readU64(d, 80),
        current: readU64(d, 88),
      };
    case Permission.Program:
      return { kind: 'program', programId: readAddress(d, 0) };
    default:
      return { kind: 'other', permission };
  }
}

/** Decodes a role's action bytes as stored in the Swig config account. */
export function decodeActions(data: Uint8Array, count: number): DecodedAction[] {
  const out: DecodedAction[] = [];
  let cursor = 0;
  for (let i = 0; i < count; i += 1) {
    const permission = readU16(data, cursor);
    const length = readU16(data, cursor + 2);
    const boundary = readU32(data, cursor + 4);
    const start = cursor + HEADER_LENGTH;
    if (boundary !== start + length || boundary > data.length) {
      throw new RangeError('Malformed Swig action list');
    }
    out.push(decodeBody(permission, data.subarray(start, boundary)));
    cursor = boundary;
  }
  return out;
}
