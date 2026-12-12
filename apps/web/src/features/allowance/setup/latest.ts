import type { AllowancePermit } from '../gate/permit';
import { sameExit, type PermitSummary } from '../gate/summary';

/**
 * The permit handed back after the passkey, when it still shows what the
 * sheet showed. A different one is not signed.
 */
export function sameShown(shown: PermitSummary, fresh: AllowancePermit): AllowancePermit | null {
  return sameExit(shown, fresh.summary) ? fresh : null;
}
