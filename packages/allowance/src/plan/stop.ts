// Stop AI: take the device key's roles away. Two paths, both on-chain:
// - the root's (the main wallet, with the passkey): works from any device,
//   so it is the path for a lost phone;
// - the device's own: a role may remove itself without ManageAuthority, so
//   the device can stop the AI at once with no passkey. It pays the fee from
//   its float. With a rent claimer set, the freed rent goes to the main
//   wallet and the removal must name it; without one, to the device.
// Removing a role never loosens anything, so neither path needs a check
// beyond the signer.

import type { Address } from '@solana/kit';
import * as z from 'zod';

import { getRemoveRoleInstruction } from '../instructions/roles';
import { packSegments, planTransaction, type Segment } from './message';
import {
  AddressSchema,
  ComputeBudgetSchema,
  distinct,
  parseInput,
  RentClaimerSchema,
  RoleIdSchema,
} from './schema';
import { refused, type PlannedTransaction, type PlanResult } from './types';

const StopInputSchema = z.object({
  config: AddressSchema,
  /** Who signs: the main wallet (root) or the device key (each role removes itself). */
  by: z.enum(['main', 'device']),
  key: AddressSchema,
  /** The device's role ids, as the reader or matchesPreset found them. Never 0. */
  roleIds: z
    .array(RoleIdSchema.min(1))
    .min(1)
    .max(4)
    .refine((ids) => distinct(ids.map(String))),
  /** The rent claimer the reader found, or null. */
  rentClaimer: RentClaimerSchema,
  computeBudget: ComputeBudgetSchema,
});

export type StopInput = z.input<typeof StopInputSchema>;
type Stop = z.output<typeof StopInputSchema>;

export function stopSegment(stop: Stop): Segment {
  const claimer = stop.rentClaimer === null ? {} : { rentClaimer: stop.rentClaimer };
  const rentTo: Address = stop.rentClaimer ?? stop.key;
  return {
    instructions: stop.roleIds.map((roleId) =>
      getRemoveRoleInstruction({
        swig: stop.config,
        payer: stop.key,
        actingRoleId: stop.by === 'main' ? 0 : roleId,
        actingAuthority: stop.key,
        roleId,
        ...claimer,
      }),
    ),
    effects: stop.roleIds.map((roleId) => ({
      kind: 'remove_role' as const,
      roleId,
      by: stop.by,
      rentTo,
    })),
  };
}

export function parseStop(input: StopInput): PlanResult<Stop> {
  return parseInput(StopInputSchema, input);
}

/** One transaction that removes the device's roles. */
export function planStopAi(input: StopInput): PlanResult<PlannedTransaction> {
  const parsed = parseStop(input);
  if (!parsed.ok) {
    return parsed;
  }
  const stop = parsed.value;
  return planTransaction({
    signer: { kind: stop.by, address: stop.key },
    computeBudget: stop.computeBudget,
    ...stopSegment(stop),
  });
}

/** Stop AI and Move AI funds home, together where they fit, else stop first. */
export function packStopAndHome(
  stop: Stop,
  home: Segment | null,
): PlanResult<PlannedTransaction[]> {
  if (stop.by !== 'main') {
    return refused('invalid_input');
  }
  const signer = { kind: 'main' as const, address: stop.key };
  const segments = home === null ? [stopSegment(stop)] : [stopSegment(stop), home];
  return packSegments({ signer, computeBudget: stop.computeBudget }, segments);
}
