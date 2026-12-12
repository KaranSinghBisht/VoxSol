import { baseUnitsToDecimal } from '@voxsol/intents/base-units';
import type { PlannedEffect } from '@voxsol/allowance';
import { PASSKEY_PRIORITY_FEE } from '../gate/constants';
import { DEVICE_FLOAT_LAMPORTS } from '../sizing';
import type { ShownFigures } from './figures';

const SIGNATURE_FEE = 5_000n;

/** One signature, plus the priority cap the static check allows. */
export function stepFee(): bigint {
  return SIGNATURE_FEE + PASSKEY_PRIORITY_FEE;
}

/** The 0.01 SOL the device keeps. It is a compiled amount, shown from that constant. */
export function floatText(): string {
  return baseUnitsToDecimal(DEVICE_FLOAT_LAMPORTS, 9);
}

export function networkFeeText(transactions: number): string {
  return baseUnitsToDecimal(stepFee() * BigInt(transactions), 9);
}

/**
 * What the check step numbers for one transaction. The approval does not
 * compare these with the first permit. Rent is read from the simulation.
 */
export function plannedFigures(effects: readonly PlannedEffect[]): ShownFigures {
  const leaves: bigint[] = [];
  for (const effect of effects) {
    if (effect.kind === 'wrap_sol' || effect.kind === 'move_sol') leaves.push(effect.lamports);
    if (effect.kind === 'move_token') leaves.push(effect.amount);
  }
  return { fee: stepFee(), leaves, deposits: 0n, float: 0n };
}
