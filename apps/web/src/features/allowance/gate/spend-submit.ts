import { operationIsExit } from './constants';
import { journalAllows } from './journal';
import { allowanceLock } from './lock';
import { broadcastChecked, type ClaimedSubmit, type SubmitInput } from './submit';

export type SpendSubmitResult =
  | ClaimedSubmit
  | {
      readonly ok: false;
      readonly code:
        | 'busy'
        | 'locks_unavailable'
        | 'invalid_input'
        | 'unresolved_journal'
        | 'corrupt'
        | 'journal_failed'
        | 'device_unavailable';
    };

/**
 * The journal check, the device key, the journal write, and then the claim
 * share the allowance lock, so two tabs cannot both send. The loaded key
 * must be the permit's signer. An exit does not come here: it must stay
 * reachable while a pay is still unresolved.
 */
export async function submitSpend(
  locks: LockManager | null | undefined,
  input: SubmitInput,
): Promise<SpendSubmitResult> {
  if (operationIsExit(input.permit.summary.operation)) return { ok: false, code: 'invalid_input' };
  const held = await allowanceLock(locks, input.userId, () => sendIfClear(input));
  if (!held.ok) return held;
  return held.value;
}

async function sendIfClear(input: SubmitInput): Promise<SpendSubmitResult> {
  const allowed = await journalAllows(
    input.journal,
    input.userId,
    input.permit.summary.operation,
    input.delay,
  );
  if (!allowed.ok) return allowed;
  const signer = input.deviceAddress === undefined ? null : await input.deviceAddress();
  if (signer === null || signer !== input.permit.summary.signer) {
    return { ok: false, code: 'device_unavailable' };
  }
  return broadcastChecked(input);
}
