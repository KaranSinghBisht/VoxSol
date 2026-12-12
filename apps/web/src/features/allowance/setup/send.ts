import { journalAllows } from '../gate/journal';
import { allowanceLock } from '../gate/lock';
import { permitChainSlot, type AllowancePermit } from '../gate/permit';
import { submitAllowance, type SubmitInput, type SubmitResult } from '../gate/submit';
import type { PinResult } from '../pin';

export type SendSetupResult =
  | SubmitResult
  | {
      readonly ok: false;
      readonly code:
        | 'pin_mismatch'
        | 'chain_unavailable'
        | 'unresolved_journal'
        | 'corrupt'
        | 'busy'
        | 'locks_unavailable';
    };

async function pinNow(pin: () => Promise<PinResult>): Promise<PinResult | 'chain_unavailable'> {
  try {
    return await pin();
  } catch {
    return 'chain_unavailable';
  }
}

function pinBlocks(
  pin: PinResult,
  permit: AllowancePermit,
): 'pin_mismatch' | 'chain_unavailable' | null {
  if (!pin.ok) return pin.problem === 'pin_mismatch' ? 'pin_mismatch' : 'chain_unavailable';
  const slot = permitChainSlot(permit);
  if (slot !== null && pin.slot < slot) return 'pin_mismatch';
  return null;
}

/**
 * The journal is read, then written by the submit, while this user holds the
 * allowance lock. A second tab is busy, or finds the first write and stops.
 * An exit does not come through here.
 */
async function submitLocked(input: SubmitInput): Promise<SendSetupResult> {
  const allowed = await journalAllows(input.journal, input.userId, 'setup', input.delay);
  if (!allowed.ok) return allowed;
  return submitAllowance(input);
}

/**
 * The pin is read again after the signature and before the send. A mismatch,
 * or a slot older than the one the permit was judged at, is not sent.
 */
export async function sendSetup(
  input: SubmitInput,
  pin: () => Promise<PinResult>,
  locks: LockManager | null | undefined,
): Promise<SendSetupResult> {
  const read = await pinNow(pin);
  if (read === 'chain_unavailable') return { ok: false, code: 'chain_unavailable' };
  const blocked = pinBlocks(read, input.permit);
  if (blocked !== null) return { ok: false, code: blocked };
  const locked = await allowanceLock(locks, input.userId, () => submitLocked(input));
  if (!locked.ok) return locked;
  return locked.value;
}
