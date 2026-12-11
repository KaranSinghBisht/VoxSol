// What matchesSetupStep reads off the account bytes, at no slot. The view at
// slot 0 shows stored current as available and stored lastReset as windowStart,
// but it still drops a second limit for one mint, a non-canonical action
// length, and every role whose id is 0 but the first.

import type { Address } from '@solana/kit';

import { Permission, type DecodedAction } from '../actions';
import { readU16, readU32 } from '../bytes';
import {
  decodeSwigState,
  readSwigLayout,
  type RoleSpan,
  type SwigRole,
  type SwigState,
} from '../state';
import type { PresetDifference } from './preset';

const KEPT_LENGTH: Readonly<Record<number, number>> = {
  [Permission.All]: 0,
  [Permission.Program]: 32,
  [Permission.TokenLimit]: 40,
  [Permission.TokenRecurringLimit]: 64,
  [Permission.TokenRecurringDestinationLimit]: 96,
};

interface ActionHeader {
  readonly permission: number;
  readonly length: number;
}

function keptLength(permission: number, length: number): boolean {
  return KEPT_LENGTH[permission] === length;
}

/** The program numbers roles once each. Two with one id would let one be read in the other's place. */
function duplicateRole(state: SwigState): PresetDifference | null {
  const seen = new Set<number>();
  for (const role of state.roles) {
    if (seen.has(role.id)) return { code: 'unexpected_role', roleId: role.id };
    seen.add(role.id);
  }
  return null;
}

function actionHeaders(data: Uint8Array, span: RoleSpan): ActionHeader[] | null {
  const start = span.start + 16 + span.authorityLength;
  const region = data.subarray(start, span.end);
  const headers: ActionHeader[] = [];
  let cursor = 0;
  for (let index = 0; index < span.actionCount; index += 1) {
    const permission = readU16(region, cursor);
    const length = readU16(region, cursor + 2);
    const boundary = readU32(region, cursor + 4);
    const body = cursor + 8;
    if (boundary !== body + length || boundary > region.length) {
      throw new RangeError('Malformed Swig action list');
    }
    headers.push({ permission, length });
    cursor = boundary;
  }
  if (cursor !== region.length) return null;
  return headers;
}

function uninterpreted(data: Uint8Array, span: RoleSpan): PresetDifference | null {
  const headers = actionHeaders(data, span);
  if (headers === null) {
    return span.id === 0
      ? { code: 'root_permissions', roleId: 0 }
      : { code: 'unexpected_permission', roleId: span.id };
  }
  for (const header of headers) {
    if (!keptLength(header.permission, header.length)) {
      return span.id === 0
        ? { code: 'root_permissions', roleId: 0 }
        : { code: 'unexpected_permission', roleId: span.id };
    }
  }
  return null;
}

function repeatedLimit(role: SwigRole): Address | null {
  const seen = new Set<string>();
  for (const action of role.actions) {
    const key = limitKey(action);
    if (key === null) continue;
    if (seen.has(key)) return keyMint(action);
    seen.add(key);
  }
  return null;
}

function limitKey(action: DecodedAction): string | null {
  if (action.kind === 'tokenLimit' || action.kind === 'tokenRecurringLimit') {
    return `${action.kind}:${action.mint}`;
  }
  if (action.kind === 'tokenRecurringDestinationLimit') {
    return `destination:${action.mint}:${action.destination}`;
  }
  return null;
}

function keyMint(action: DecodedAction): Address | null {
  if (
    action.kind === 'tokenLimit' ||
    action.kind === 'tokenRecurringLimit' ||
    action.kind === 'tokenRecurringDestinationLimit'
  ) {
    return action.mint;
  }
  return null;
}

function duplicateLimits(state: SwigState): PresetDifference | null {
  for (const role of state.roles) {
    const mint = repeatedLimit(role);
    if (mint !== null) return { code: 'unexpected_token', roleId: role.id, mint };
  }
  return null;
}

/** A role id used twice, an action the reader does not keep in full, or two limits of one kind for one mint. */
export function setupByteDifference(data: Uint8Array): PresetDifference | null {
  const state = decodeSwigState(data);
  const layout = readSwigLayout(data);
  const twice = duplicateRole(state);
  if (twice !== null) return twice;
  for (const span of layout.roles) {
    const found = uninterpreted(data, span);
    if (found !== null) return found;
  }
  return duplicateLimits(state);
}

function freshRecurring(
  roleId: number,
  mint: Address,
  destination: Address | undefined,
  window: bigint,
  limit: bigint,
  current: bigint,
  lastReset: bigint,
): PresetDifference | null {
  const where = destination === undefined ? { roleId, mint } : { roleId, mint, destination };
  if (window <= 0n) return { code: 'window_length', ...where };
  if (current !== limit) return { code: 'counter_not_zero', ...where };
  if (lastReset !== 0n) return { code: 'counter_not_zero', ...where };
  return null;
}

function freshAction(roleId: number, action: DecodedAction): PresetDifference | null {
  if (action.kind === 'tokenRecurringLimit') {
    return freshRecurring(
      roleId,
      action.mint,
      undefined,
      action.window,
      action.limit,
      action.current,
      action.lastReset,
    );
  }
  if (action.kind === 'tokenRecurringDestinationLimit') {
    return freshRecurring(
      roleId,
      action.mint,
      action.destination,
      action.window,
      action.limit,
      action.current,
      action.lastReset,
    );
  }
  return null;
}

/**
 * A freshly added recurring limit stores current equal to its limit, lastReset
 * 0 and a window longer than zero. Confirmed on the program for both kinds.
 * A destination limit may be stored otherwise; this still refuses it.
 */
export function freshRoleCounters(role: SwigRole): PresetDifference | null {
  for (const action of role.actions) {
    const found = freshAction(role.id, action);
    if (found !== null) return found;
  }
  return null;
}
