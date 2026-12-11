// Byte edits of a Swig config account. The program will not write these;
// the tests that use them say so.

import { readU16, readU32, readU64, u16, u32, u64 } from '../../src/bytes';
import { readSwigLayout } from '../../src/state';

export interface ActionAt {
  readonly header: number;
  readonly body: number;
  readonly length: number;
}

export function findAction(
  data: Uint8Array,
  roleId: number,
  permission: number,
  occurrence = 0,
): ActionAt | null {
  const role = readSwigLayout(data).roles.find((item) => item.id === roleId);
  if (role === undefined) return null;
  const actionsStart = role.start + 16 + role.authorityLength;
  let cursor = actionsStart;
  let seen = 0;
  while (cursor < role.end) {
    const perm = readU16(data, cursor);
    const length = readU16(data, cursor + 2);
    const boundary = readU32(data, cursor + 4);
    if (perm === permission) {
      if (seen === occurrence) return { header: cursor, body: cursor + 8, length };
      seen += 1;
    }
    cursor = actionsStart + boundary;
  }
  return null;
}

export function actionU64(
  data: Uint8Array,
  roleId: number,
  permission: number,
  bodyOffset: number,
  occurrence = 0,
): bigint {
  const action = findAction(data, roleId, permission, occurrence);
  if (action === null) throw new Error('no action');
  return readU64(data, action.body + bodyOffset);
}

export function patchActionU64(
  data: Uint8Array,
  roleId: number,
  permission: number,
  bodyOffset: number,
  value: bigint,
  occurrence = 0,
): Uint8Array {
  const copy = new Uint8Array(data);
  const action = findAction(copy, roleId, permission, occurrence);
  if (action === null) throw new Error('no action');
  copy.set(u64(value), action.body + bodyOffset);
  return copy;
}

export function patchEveryU64(
  data: Uint8Array,
  roleId: number,
  permission: number,
  bodyOffset: number,
  value: bigint,
): Uint8Array {
  let copy = data;
  for (let occurrence = 0; occurrence < 8; occurrence += 1) {
    if (findAction(copy, roleId, permission, occurrence) === null) return copy;
    copy = patchActionU64(copy, roleId, permission, bodyOffset, value, occurrence);
  }
  throw new Error('too many actions');
}

/** Insert one body byte and keep action and role boundaries consistent. */
export function widenAction(data: Uint8Array, roleId: number, permission: number): Uint8Array {
  const role = readSwigLayout(data).roles.find((item) => item.id === roleId);
  if (role === undefined) throw new Error('no role');
  const actionsStart = role.start + 16 + role.authorityLength;
  let cursor = actionsStart;
  let insertAt = -1;
  while (cursor < role.end) {
    const perm = readU16(data, cursor);
    const length = readU16(data, cursor + 2);
    const boundary = readU32(data, cursor + 4);
    if (perm === permission) {
      insertAt = cursor + 8 + length;
      break;
    }
    cursor = actionsStart + boundary;
  }
  if (insertAt < 0) throw new Error('no action');
  const next = new Uint8Array(data.length + 1);
  next.set(data.subarray(0, insertAt), 0);
  next.set(data.subarray(insertAt), insertAt + 1);
  fixAfterInsert(next, data, insertAt);
  return next;
}

function fixAfterInsert(next: Uint8Array, original: Uint8Array, insertAt: number): void {
  const layout = readSwigLayout(original);
  for (const role of layout.roles) {
    const start = role.start >= insertAt ? role.start + 1 : role.start;
    if (role.end > insertAt) {
      next.set(u32(role.boundary + 1), start + 12);
    }
    const actionsStart = role.start + 16 + role.authorityLength;
    const inside = insertAt >= actionsStart && insertAt <= role.end;
    if (!inside) continue;
    let cursor = actionsStart;
    while (cursor < role.end) {
      const length = readU16(original, cursor + 2);
      const boundary = readU32(original, cursor + 4);
      const absoluteEnd = actionsStart + boundary;
      const header = cursor >= insertAt ? cursor + 1 : cursor;
      if (absoluteEnd >= insertAt) {
        next.set(u32(boundary + 1), header + 4);
      }
      if (cursor < insertAt && absoluteEnd >= insertAt) {
        next.set(u16(length + 1), header + 2);
      }
      cursor = absoluteEnd;
    }
  }
}

/** One extra byte after the role's actions. Action boundaries stay; the view ignores it. */
export function appendRolePadding(data: Uint8Array, roleId: number): Uint8Array {
  const layout = readSwigLayout(data);
  const role = layout.roles.find((item) => item.id === roleId);
  if (role === undefined) throw new Error('no role');
  const insertAt = role.end;
  const next = new Uint8Array(data.length + 1);
  next.set(data.subarray(0, insertAt), 0);
  next.set(data.subarray(insertAt), insertAt + 1);
  for (const item of layout.roles) {
    if (item.end < insertAt) continue;
    const start = item.start >= insertAt ? item.start + 1 : item.start;
    next.set(u32(item.boundary + 1), start + 12);
  }
  return next;
}

export function patchBytes(data: Uint8Array, at: number, bytes: Uint8Array): Uint8Array {
  const copy = new Uint8Array(data);
  copy.set(bytes, at);
  return copy;
}

export function dropTail(data: Uint8Array): Uint8Array {
  return data.slice(0, readSwigLayout(data).tailStart);
}
