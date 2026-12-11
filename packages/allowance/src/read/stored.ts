// Counters as they are stored, ignoring the slot. readAllowance folds a stale
// window back to its full cap, so a current above its limit is invisible at a
// mainnet slot. matchesPreset keeps its own rule; the gate calls this beside it.

import type { DecodedAction } from '../actions';
import { decodeSwigState, type SwigRole } from '../state';
import type { PresetDifference } from './preset';

export type StoredCapCheck =
  { readonly ok: true } | { readonly ok: false; readonly difference: PresetDifference };

function overCap(roleId: number, action: DecodedAction): PresetDifference | null {
  if (action.kind === 'tokenRecurringLimit' && action.current > action.limit) {
    return { code: 'window_cap', roleId, mint: action.mint };
  }
  if (action.kind === 'tokenRecurringDestinationLimit' && action.current > action.limit) {
    return {
      code: 'window_cap',
      roleId,
      mint: action.mint,
      destination: action.destination,
    };
  }
  if (action.kind === 'solRecurringLimit' && action.current > action.limit) {
    return { code: 'window_cap', roleId };
  }
  return null;
}

function roleOverCap(role: SwigRole): PresetDifference | null {
  for (const action of role.actions) {
    const found = overCap(role.id, action);
    if (found !== null) return found;
  }
  return null;
}

/**
 * Refuses a stored recurring counter above its own limit. An honest account
 * never has one: spending only lowers current, and a refill sets it back to
 * the limit. A current below the limit is a spent counter, which matchesPreset
 * allows, so this does not.
 */
export function checkStoredCaps(data: Uint8Array): StoredCapCheck {
  const state = decodeSwigState(data);
  for (const role of state.roles) {
    const found = roleOverCap(role);
    if (found !== null) return { ok: false, difference: found };
  }
  return { ok: true };
}
