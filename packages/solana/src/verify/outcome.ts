import type { Address } from '@solana/kit';
import type { Movement, ObservedChange } from '../observe/types';
import { passes, refuse, type Checked } from '../refusal';
import { SOL_RESERVE_LAMPORTS } from './approval';

/** The movement of `mint`, or nothing moving. */
export function movementOf(observed: ObservedChange, mint: Address): Movement {
  return observed.movements.find((each) => each.mint === mint) ?? { mint, leaves: 0n, arrives: 0n };
}

/** What the user pays in network fees: nothing when someone else pays. */
export function feePaidByUser(observed: ObservedChange): bigint {
  const { fee } = observed;
  return fee.paidByUser ? fee.base + fee.priority : 0n;
}

/** Nothing the user controls gets a new owner, delegate or close authority. */
export function checkAuthorities(observed: ObservedChange): Checked<null> {
  return observed.authorityChanges.length === 0 ? passes(null) : refuse('authority_changed');
}

/**
 * Swaps and sends never touch the last 0.005 SOL. A transaction that leaves
 * the wallet's native SOL unchanged or higher (a gasless swap, say) passes
 * even below the reserve: it doesn't touch it.
 */
export function checkReserve(observed: ObservedChange): Checked<null> {
  const { lamportsBefore, lamportsAfter } = observed.wallet;
  const touched = lamportsAfter < lamportsBefore;
  return touched && lamportsAfter < SOL_RESERVE_LAMPORTS ? refuse('sol_reserve') : passes(null);
}

/** Only the listed mints may move at all. */
export function onlyMints(observed: ObservedChange, mints: readonly Address[]): Checked<null> {
  const stray = observed.movements.some((each) => !mints.includes(each.mint));
  return stray ? refuse('unexpected_movement') : passes(null);
}

/** Runs checks in order and stops at the first refusal. */
export function firstRefusal(checks: readonly (() => Checked<null>)[]): Checked<null> {
  for (const check of checks) {
    const result = check();
    if (!result.ok) return result;
  }
  return passes(null);
}
