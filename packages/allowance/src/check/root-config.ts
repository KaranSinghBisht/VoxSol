// What a Stop or a Move home may do to the Swig config account. Both sides
// are the account bytes. They are read here at no slot, so a stored counter
// is the counter. checkRootHome requires every byte to match. checkRootStop
// allows the role count to fall, and the boundary of a role that sat after a
// removed one to move: the program rewrites that field when it compacts.
// Every other byte of a surviving role stays, including bytes the view drops.

import * as z from 'zod';

import { readSwigLayout, readSwigTail, type RoleSpan, type SwigLayout } from '../state';
import { passes, refuse, type RootChecked, type RootRefusal } from './root-refusals';

export interface CheckedRootAccounts {
  /** Role ids present after the transaction, in the account's order. */
  readonly kept: readonly number[];
}

const RemovedSchema = z.array(z.number().int().nonnegative().max(0xffff_ffff)).max(8);
const HEADER_LENGTH = 48;
const POSITION_PREFIX = 12;
const POSITION_LENGTH = 16;

function sameRange(
  left: Uint8Array,
  leftStart: number,
  leftEnd: number,
  right: Uint8Array,
  rightStart: number,
  rightEnd: number,
): boolean {
  if (leftEnd - leftStart !== rightEnd - rightStart) return false;
  for (let index = 0; index < leftEnd - leftStart; index += 1) {
    if (left[leftStart + index] !== right[rightStart + index]) return false;
  }
  return true;
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  return sameRange(left, 0, left.length, right, 0, right.length);
}

/** Discriminator, bump, id, wallet bump, padding and sub-account counter. Role count may change. */
function rawHeader(before: Uint8Array, after: Uint8Array): RootRefusal | null {
  if (before.length < HEADER_LENGTH || after.length < HEADER_LENGTH) return 'invalid_expected';
  if (before[0] !== after[0]) return 'header_changed';
  if (before[1] !== after[1]) return 'header_changed';
  if (!sameRange(before, 2, 34, after, 2, 34)) return 'header_changed';
  if (!sameRange(before, 36, 40, after, 36, 40)) return 'next_id_changed';
  if (before[40] !== after[40]) return 'header_changed';
  if (!sameRange(before, 41, 48, after, 41, 48)) return 'header_changed';
  return null;
}

function namedRoles(
  ids: readonly number[],
  removed: readonly number[],
): RootChecked<ReadonlySet<number>> {
  if (removed.includes(0)) return refuse('removes_root');
  if (new Set(removed).size !== removed.length) return refuse('duplicate_role');
  const present = new Set(ids);
  if (removed.some((id) => !present.has(id))) return refuse('role_not_present');
  return passes(new Set(removed));
}

function membership(
  before: readonly RoleSpan[],
  after: readonly RoleSpan[],
  removed: ReadonlySet<number>,
): RootRefusal | null {
  if (after.some((role) => removed.has(role.id))) return 'role_remains';
  const beforeIds = new Set(before.map((role) => role.id));
  if (after.some((role) => !beforeIds.has(role.id))) return 'unexpected_role';
  const afterIds = new Set(after.map((role) => role.id));
  const missing = before.some((role) => !removed.has(role.id) && !afterIds.has(role.id));
  if (missing) return 'role_removed';
  return null;
}

function tailDifference(
  beforeData: Uint8Array,
  afterData: Uint8Array,
  before: SwigLayout,
  after: SwigLayout,
): RootRefusal | null {
  const beforeTail = readSwigTail(beforeData, before.tailStart);
  const afterTail = readSwigTail(afterData, after.tailStart);
  if (beforeTail.rentClaimer !== afterTail.rentClaimer) return 'rent_claimer_changed';
  const sameTail = sameRange(
    beforeData,
    before.tailStart,
    beforeData.length,
    afterData,
    after.tailStart,
    afterData.length,
  );
  if (!sameTail) return 'tail_changed';
  return null;
}

function rootKey(
  beforeData: Uint8Array,
  afterData: Uint8Array,
  before: SwigLayout,
  after: SwigLayout,
): RootRefusal | null {
  const left = before.roles.find((role) => role.id === 0);
  const right = after.roles.find((role) => role.id === 0);
  if (left === undefined || right === undefined) return 'root_changed';
  const leftAt = left.start + POSITION_LENGTH;
  const rightAt = right.start + POSITION_LENGTH;
  const same = sameRange(
    beforeData,
    leftAt,
    leftAt + left.authorityLength,
    afterData,
    rightAt,
    rightAt + right.authorityLength,
  );
  if (!same) return 'root_changed';
  return null;
}

function oneRole(
  beforeData: Uint8Array,
  afterData: Uint8Array,
  want: RoleSpan,
  got: RoleSpan,
): RootRefusal | null {
  const prefix = sameRange(
    beforeData,
    want.start,
    want.start + POSITION_PREFIX,
    afterData,
    got.start,
    got.start + POSITION_PREFIX,
  );
  if (!prefix) return 'role_changed';
  const body = sameRange(
    beforeData,
    want.start + POSITION_LENGTH,
    want.end,
    afterData,
    got.start + POSITION_LENGTH,
    got.end,
  );
  if (!body) return 'role_changed';
  return null;
}

function surviving(
  beforeData: Uint8Array,
  afterData: Uint8Array,
  before: SwigLayout,
  after: SwigLayout,
  removed: ReadonlySet<number>,
): RootRefusal | null {
  const expected = before.roles.filter((role) => !removed.has(role.id));
  if (expected.length !== after.roles.length) return 'role_changed';
  for (let index = 0; index < expected.length; index += 1) {
    const want = expected[index];
    const got = after.roles[index];
    if (want === undefined || got === undefined) return 'role_changed';
    if (want.id !== got.id) return 'role_changed';
    const reason = oneRole(beforeData, afterData, want, got);
    if (reason !== null) return reason;
  }
  return null;
}

function explain(
  beforeData: Uint8Array,
  afterData: Uint8Array,
  removed: ReadonlySet<number>,
): RootRefusal | null {
  const header = rawHeader(beforeData, afterData);
  if (header !== null) return header;
  const before = readSwigLayout(beforeData);
  const after = readSwigLayout(afterData);
  const tail = tailDifference(beforeData, afterData, before, after);
  if (tail !== null) return tail;
  const root = rootKey(beforeData, afterData, before, after);
  if (root !== null) return root;
  const members = membership(before.roles, after.roles, removed);
  if (members !== null) return members;
  if (after.header.roleCount !== before.header.roleCount - removed.size) return 'role_changed';
  return surviving(beforeData, afterData, before, after, removed);
}

function invalidAccount(error: unknown): boolean {
  return error instanceof RangeError || error instanceof TypeError;
}

/**
 * Passes when the roles after are the roles before minus `removed`, byte for
 * byte apart from a boundary the program rewrote while compacting, and the
 * header fields other than the role count are unchanged. `removed` names at
 * least one role. Role 0 cannot be removed.
 */
export function checkRootStop(
  before: Uint8Array,
  after: Uint8Array,
  removed: readonly number[],
): RootChecked<CheckedRootAccounts> {
  const parsed = RemovedSchema.safeParse(removed);
  if (!parsed.success) return refuse('invalid_expected');
  if (parsed.data.length === 0) return refuse('invalid_expected');
  try {
    const beforeLayout = readSwigLayout(before);
    const named = namedRoles(
      beforeLayout.roles.map((role) => role.id),
      parsed.data,
    );
    if (!named.ok) return named;
    const reason = explain(before, after, named.value);
    if (reason !== null) return refuse(reason);
    return passes({ kept: readSwigLayout(after).roles.map((role) => role.id) });
  } catch (error) {
    if (invalidAccount(error)) return refuse('invalid_expected');
    throw error;
  }
}

/**
 * Passes when Move home leaves the config account byte for byte identical,
 * boundaries included. A role that is gone is `role_removed`.
 */
export function checkRootHome(
  before: Uint8Array,
  after: Uint8Array,
): RootChecked<CheckedRootAccounts> {
  try {
    if (sameBytes(before, after)) {
      return passes({ kept: readSwigLayout(before).roles.map((role) => role.id) });
    }
    const reason = explain(before, after, new Set());
    return refuse(reason ?? 'role_changed');
  } catch (error) {
    if (invalidAccount(error)) return refuse('invalid_expected');
    throw error;
  }
}
