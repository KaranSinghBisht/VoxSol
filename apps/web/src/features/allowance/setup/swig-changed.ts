import type { PinResult } from '../pin';
import type { SetupState } from './model';

/**
 * When to ask whether Swig's program on Solana has changed: as the sheet
 * opens, and again when a step fails. Null while only the card on Home shows.
 */
export function swigAsk(state: SetupState): string | null {
  if (state.phase === 'card') return null;
  return `${String(state.attempt)}:${String(state.permitFailed)}`;
}

/**
 * The gate refuses every step while the program is not the one VoxSol
 * checked, so the sheet says that instead of asking four questions first.
 * Once a step has landed the money is in, and Stop and Move home come first.
 */
export function pausedNow(state: SetupState, changed: boolean): boolean {
  return changed && state.approvalIndex === 0;
}

/**
 * True only for a program that is not the checked one. A read that failed is
 * not that: the gate reads the pin itself before anything is signed.
 */
export async function swigChanged(pin: () => Promise<PinResult>): Promise<boolean> {
  try {
    const read = await pin();
    return !read.ok && read.problem === 'pin_mismatch';
  } catch {
    return false;
  }
}
