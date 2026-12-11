import type { LeftBehind, PlannedEffect } from '@voxsol/allowance';
import type { ExitOperation } from './constants';

const MOVES = new Set([
  'move_token',
  'move_sol',
  'unwrap_sol',
  'close_token_account',
  'open_token_account',
]);

/** What this one transaction does. A packed plan that only removed roles is a stop. */
export function operationOf(effects: readonly PlannedEffect[]): ExitOperation | null {
  let removes = false;
  let moves = false;
  for (const effect of effects) {
    if (effect.kind === 'remove_role') removes = true;
    if (MOVES.has(effect.kind)) moves = true;
  }
  if (removes && moves) return 'stop_and_home';
  if (removes) return 'stop';
  if (moves) return 'move_home';
  return null;
}

export function removedIds(effects: readonly PlannedEffect[]): number[] {
  const ids: number[] = [];
  for (const effect of effects) {
    if (effect.kind === 'remove_role') ids.push(effect.roleId);
  }
  return ids;
}

export function leftBehindOf(effects: readonly PlannedEffect[]): readonly LeftBehind[] {
  for (const effect of effects) {
    if (effect.kind === 'left_behind') return effect.items;
  }
  return [];
}
