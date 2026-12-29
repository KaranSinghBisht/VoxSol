// The device key's life: moving the allowance to a new device, and topping
// up the old one's fee float. A new device takes over the existing roles with
// ReplaceAuthorityV1, which keeps the role ids and every counter (what was
// spent today stays spent), in one root transaction; the old key can no
// longer sign for them the moment it lands. The old device's float stays on
// the old device: only its key can move it.

import { createNoopSigner } from '@solana/kit';
import { getTransferSolInstruction } from '@solana-program/system';
import * as z from 'zod';

import { getReplaceRoleKeyInstruction } from '../instructions/roles';
import { planTransaction, type Segment } from './message';
import {
  AddressSchema,
  AmountSchema,
  ComputeBudgetSchema,
  distinct,
  parseInput,
  QuantitySchema,
  RoleIdSchema,
} from './schema';
import { refused, type PlannedEffect, type PlannedTransaction, type PlanResult } from './types';

const ReplaceDeviceInputSchema = z.object({
  config: AddressSchema,
  main: AddressSchema,
  newDevice: AddressSchema,
  /** The device's role ids, as the reader found them. Never 0. */
  roleIds: z
    .array(RoleIdSchema.min(1))
    .min(1)
    .max(4)
    .refine((ids) => distinct(ids.map(String))),
  /** Lamports for the new device's fees; 0 for none. */
  floatLamports: QuantitySchema,
  computeBudget: ComputeBudgetSchema,
});

export type ReplaceDeviceInput = z.input<typeof ReplaceDeviceInputSchema>;
type ReplaceDevice = z.output<typeof ReplaceDeviceInputSchema>;

function floatSegment(
  main: ReplaceDevice['main'],
  to: ReplaceDevice['main'],
  lamports: bigint,
): Segment {
  if (lamports === 0n) {
    return { instructions: [], effects: [] };
  }
  const source = createNoopSigner(main);
  return {
    instructions: [getTransferSolInstruction({ source, destination: to, amount: lamports })],
    effects: [{ kind: 'move_sol', from: main, to, lamports }],
  };
}

/** One root transaction: the new device's key on every role, and its float. */
export function planReplaceDevice(input: ReplaceDeviceInput): PlanResult<PlannedTransaction> {
  const parsed = parseInput(ReplaceDeviceInputSchema, input);
  if (!parsed.ok) {
    return parsed;
  }
  const replace = parsed.value;
  if (replace.newDevice === replace.main) {
    return refused('invalid_input');
  }
  const instructions = replace.roleIds.map((roleId) =>
    getReplaceRoleKeyInstruction({
      swig: replace.config,
      actingRoleId: 0,
      actingAuthority: replace.main,
      roleId,
      authority: replace.newDevice,
    }),
  );
  const effects: PlannedEffect[] = replace.roleIds.map((roleId) => ({
    kind: 'replace_role_key',
    roleId,
    key: replace.newDevice,
  }));
  const float = floatSegment(replace.main, replace.newDevice, replace.floatLamports);
  return planTransaction({
    signer: { kind: 'main', address: replace.main },
    computeBudget: replace.computeBudget,
    instructions: [...instructions, ...float.instructions],
    effects: [...effects, ...float.effects],
  });
}

const TopUpInputSchema = z.object({
  main: AddressSchema,
  device: AddressSchema,
  /** The device key's balance now, read by the caller. */
  currentLamports: QuantitySchema,
  /** The balance to top up to. */
  targetLamports: AmountSchema,
  computeBudget: ComputeBudgetSchema,
});

export type TopUpInput = z.input<typeof TopUpInputSchema>;

/** The main wallet tops the device key's fee float up to the target. */
export function planTopUpFloat(input: TopUpInput): PlanResult<PlannedTransaction> {
  const parsed = parseInput(TopUpInputSchema, input);
  if (!parsed.ok) {
    return parsed;
  }
  const { main, device, currentLamports, targetLamports, computeBudget } = parsed.value;
  if (main === device) {
    return refused('invalid_input');
  }
  if (currentLamports >= targetLamports) {
    return refused('nothing_to_do');
  }
  return planTransaction({
    signer: { kind: 'main', address: main },
    computeBudget,
    ...floatSegment(main, device, targetLamports - currentLamports),
  });
}
