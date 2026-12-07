import { ROUTE_PLAN_TYPES } from './route-plan-schema';

/** Byte sizes of Borsh primitives. */
const SIZES: Readonly<Record<string, number>> = {
  bool: 1,
  u8: 1,
  i8: 1,
  u16: 2,
  i16: 2,
  u32: 4,
  i32: 4,
  u64: 8,
  i64: 8,
  u128: 16,
  i128: 16,
  pubkey: 32,
};

/**
 * Deeper than any route plan nests (a DynamicV1 step whose candidate carries
 * remaining-accounts info reaches 9); a cycle would recurse forever without it.
 */
const MAX_DEPTH = 12;

/** `arr:N:T`: N values of T in a row, with no length prefix. */
const FIXED_ARRAY = /^arr:(\d+):(.+)$/;

/** A cursor over instruction data. Every read checks the bounds. */
interface Cursor {
  readonly data: Uint8Array;
  readonly view: DataView;
}

function u32At(cursor: Cursor, offset: number): number | null {
  return offset + 4 <= cursor.data.length ? cursor.view.getUint32(offset, true) : null;
}

function skipFields(cursor: Cursor, fields: readonly string[], offset: number, depth: number) {
  let at: number | null = offset;
  for (const field of fields) {
    if (at === null) return null;
    at = skipType(cursor, field, at, depth + 1);
  }
  return at;
}

function skipVec(cursor: Cursor, inner: string, offset: number, depth: number): number | null {
  const count = u32At(cursor, offset);
  // Every element takes at least one byte, so a count past the data is a lie.
  if (count === null || count > cursor.data.length - offset) return null;
  let at: number | null = offset + 4;
  for (let index = 0; index < count && at !== null; index += 1) {
    at = skipType(cursor, inner, at, depth + 1);
  }
  return at;
}

function skipDefined(cursor: Cursor, name: string, offset: number, depth: number) {
  const type = Object.hasOwn(ROUTE_PLAN_TYPES, name) ? ROUTE_PLAN_TYPES[name] : undefined;
  if (type === undefined) return null;
  if ('struct' in type) return skipFields(cursor, type.struct, offset, depth);
  const variant = type.enum[cursor.data[offset] ?? -1];
  if (variant === undefined) return null;
  return skipFields(cursor, variant === '' ? [] : variant.split(','), offset + 1, depth);
}

function skipArray(cursor: Cursor, type: string, offset: number, depth: number): number | null {
  const [, count, inner] = FIXED_ARRAY.exec(type) ?? [];
  if (count === undefined || inner === undefined) return null;
  let at: number | null = offset;
  for (let index = 0; index < Number(count) && at !== null; index += 1) {
    at = skipType(cursor, inner, at, depth + 1);
  }
  return at;
}

/** A primitive: in bounds, and for a bool exactly 0 or 1, as Borsh requires. */
function skipPrimitive(cursor: Cursor, type: string, size: number, offset: number) {
  if (offset + size > cursor.data.length) return null;
  if (type === 'bool' && (cursor.data[offset] ?? 2) > 1) return null;
  return offset + size;
}

function skipOption(cursor: Cursor, inner: string, offset: number, depth: number) {
  const tag = cursor.data[offset];
  if (tag === 0) return offset + 1;
  return tag === 1 ? skipType(cursor, inner, offset + 1, depth + 1) : null;
}

/**
 * The offset just past one value of `type` starting at `offset`, or null when
 * the data is too short or holds something the type can't (an unknown enum
 * variant, an option tag or a bool other than 0 or 1).
 */
function skipType(cursor: Cursor, type: string, offset: number, depth: number): number | null {
  if (depth > MAX_DEPTH) return null;
  const size = SIZES[type];
  if (size !== undefined) return skipPrimitive(cursor, type, size, offset);
  if (type === 'bytes') {
    const length = u32At(cursor, offset);
    return length !== null && offset + 4 + length <= cursor.data.length
      ? offset + 4 + length
      : null;
  }
  if (type.startsWith('opt:')) return skipOption(cursor, type.slice(4), offset, depth);
  if (type.startsWith('vec:')) return skipVec(cursor, type.slice(4), offset, depth);
  if (type.startsWith('def:')) return skipDefined(cursor, type.slice(4), offset, depth);
  if (type.startsWith('arr:')) return skipArray(cursor, type, offset, depth);
  return null;
}

/**
 * The offset just past a `Vec<RoutePlanStepV2>` that starts at `offset`, or
 * null if it doesn't parse. The route plan is the last argument of the v2
 * routes, so its end must be the end of the data: anything after it is bytes
 * the program never reads.
 */
export function routePlanEnd(data: Uint8Array, offset: number): number | null {
  const cursor = { data, view: new DataView(data.buffer, data.byteOffset, data.byteLength) };
  return skipVec(cursor, 'def:RoutePlanStepV2', offset, 0);
}
