// Refilling a role's totals without a race. Every change to a trade role
// that has spent is a full rewrite (README, "How limits and windows really
// behave"), and what is left must be read before the rewrite is signed: any
// spend between the read and the rewrite would be forgotten. Removing the
// role first does not help, because removal deletes the counters with it.
//
// So the refill parks the role instead, in two root transactions:
// 1. park: ReplaceAuthorityV1 gives the role the main wallet's key. The
//    device can no longer spend through it, and its counters stay on chain.
// 2. read the account, then rewrite: an empty SignV2 signed by the main
//    wallet as the parked role checks on chain that the role is still parked
//    (so no other refill unparked it in between), the rewrite sets the new
//    totals (UpdateAuthorityV1, replace-all), and ReplaceAuthorityV1 hands
//    the role back to the device. The role id is kept.
// The rewrite also hands back a full cap per window, as every rewrite does.

import * as z from 'zod';

import type { SwigAction } from '../actions';
import type { TokenTotal } from '../budget';
import { getReplaceRoleKeyInstruction, getUpdateRoleInstruction } from '../instructions/roles';
import { getRoleKeyCheckInstruction } from '../instructions/sign';
import {
  JUPITER_PROGRAM_ADDRESS,
  payRoleActions,
  TOKEN_PROGRAM_ADDRESS,
  tradeRoleActions,
  type AllowancePreset,
} from '../presets';
import { findSwigWalletAddress } from '../program';
import type { AllowanceView, RoleView } from '../read/allowance';
import { matchesPreset } from '../read/preset';
import { planTransaction } from './message';
import {
  AddressSchema,
  AmountSchema,
  ComputeBudgetSchema,
  distinct,
  parseInput,
  RoleIdSchema,
} from './schema';
import {
  planned,
  refused,
  type AllowanceRoleKind,
  type PlannedTransaction,
  type PlanResult,
} from './types';

const ParkInputSchema = z.object({
  config: AddressSchema,
  main: AddressSchema,
  roleId: RoleIdSchema.min(1),
  computeBudget: ComputeBudgetSchema,
});

export type ParkInput = z.input<typeof ParkInputSchema>;

/** Refill, step 1: the role's key becomes the main wallet's. */
export function planRefillPark(input: ParkInput): PlanResult<PlannedTransaction> {
  const parsed = parseInput(ParkInputSchema, input);
  if (!parsed.ok) {
    return parsed;
  }
  const { config, main, roleId, computeBudget } = parsed.value;
  const park = getReplaceRoleKeyInstruction({
    swig: config,
    actingRoleId: 0,
    actingAuthority: main,
    roleId,
    authority: main,
  });
  return planTransaction({
    signer: { kind: 'main', address: main },
    computeBudget,
    instructions: [park],
    effects: [{ kind: 'park_role', roleId, key: main }],
  });
}

const RewriteInputSchema = z.object({
  config: AddressSchema,
  role: z.enum(['trade', 'pay']),
  /** The new total per token of the role, from sizeTotals at today's prices. */
  totals: z
    .array(z.object({ mint: AddressSchema, total: AmountSchema }))
    .min(1)
    .refine((totals) => distinct(totals.map((t) => t.mint))),
  /** reset: each total becomes the new one. tighten: the lower of the new one and what is left. */
  rule: z.enum(['reset', 'tighten']),
  computeBudget: ComputeBudgetSchema,
});

export type RewriteInput = z.input<typeof RewriteInputSchema> & {
  /** The account read after step 1 landed. */
  readonly view: AllowanceView;
  /** What VoxSol set up; the rest of the allowance must still match it. */
  readonly preset: AllowancePreset;
};

export interface RefillPlan {
  readonly transaction: PlannedTransaction;
  /** The preset with the new totals, to keep for the next matchesPreset. */
  readonly preset: AllowancePreset;
}

async function findParked(
  view: AllowanceView,
  preset: AllowancePreset,
  role: AllowanceRoleKind,
): Promise<PlanResult<RoleView>> {
  const program = role === 'trade' ? JUPITER_PROGRAM_ADDRESS : TOKEN_PROGRAM_ADDRESS;
  const found = view.roles.find((r) => r.id !== 0 && r.programs[0] === program);
  if (found === undefined) {
    return refused<RoleView>('role_not_found');
  }
  if (found.authority !== preset.main) {
    return refused<RoleView>('role_not_parked');
  }
  // Apart from the parked key, the allowance must be exactly the preset.
  const unparked: AllowanceView = {
    ...view,
    roles: view.roles.map((r) => (r.id === found.id ? { ...r, authority: preset.device } : r)),
  };
  const matched = await matchesPreset(unparked, preset);
  return matched.ok ? planned(found) : refused<RoleView>('invalid_input');
}

function newTotal(parked: RoleView, target: TokenTotal, rule: 'reset' | 'tighten'): bigint {
  const left = parked.tokens.find((t) => t.mint === target.mint)?.total ?? 0n;
  return rule === 'reset' || target.total < left ? target.total : left;
}

/** The preset with each total replaced, or null if the totals do not cover exactly the role's tokens. */
function refilled(
  preset: AllowancePreset,
  parked: RoleView,
  input: z.output<typeof RewriteInputSchema>,
): AllowancePreset | null {
  const total = (t: TokenTotal) => ({ mint: t.mint, total: newTotal(parked, t, input.rule) });
  const covers = (mints: readonly string[]) =>
    mints.length === input.totals.length && input.totals.every((t) => mints.includes(t.mint));
  if (input.role === 'trade') {
    const caps = preset.trade.caps;
    if (!covers(caps.map((c) => c.mint))) {
      return null;
    }
    const totals = input.totals.map(total);
    const withTotals = caps.map((c) => ({
      ...c,
      total: totals.find((t) => t.mint === c.mint)?.total ?? 0n,
    }));
    return { ...preset, trade: { ...preset.trade, caps: withTotals } };
  }
  const pay = preset.pay;
  if (pay === null || !covers((pay.totals ?? []).map((t) => t.mint))) {
    return null;
  }
  return { ...preset, pay: { ...pay, totals: input.totals.map(total) } };
}

async function roleActions(
  preset: AllowancePreset,
  role: AllowanceRoleKind,
): Promise<SwigAction[]> {
  return role === 'trade' || preset.pay === null
    ? tradeRoleActions(preset.trade)
    : payRoleActions(preset.pay);
}

/** Refill, step 2: check the role is still parked, rewrite its totals, hand it back. */
export async function planRefillRewrite(input: RewriteInput): Promise<PlanResult<RefillPlan>> {
  const parsed = parseInput(RewriteInputSchema, input);
  if (!parsed.ok) {
    return parsed;
  }
  const { config, role, computeBudget } = parsed.value;
  const { view, preset } = input;
  const parked = await findParked(view, preset, role);
  if (!parked.ok) {
    return parked;
  }
  const roleId = parked.value.id;
  const next = refilled(preset, parked.value, parsed.value);
  if (next === null) {
    return refused('invalid_input');
  }
  const main = preset.main;
  const actions = await roleActions(next, role);
  const wallet = await findSwigWalletAddress(config);
  const acting = { swig: config, actingRoleId: 0, actingAuthority: main, roleId };
  const transaction = planTransaction({
    signer: { kind: 'main', address: main },
    computeBudget,
    instructions: [
      getRoleKeyCheckInstruction({ swig: config, wallet, roleId, authority: main }),
      getUpdateRoleInstruction({ ...acting, payer: main, actions }),
      getReplaceRoleKeyInstruction({ ...acting, authority: preset.device }),
    ],
    effects: [
      { kind: 'check_role_key', roleId, key: main },
      { kind: 'rewrite_role', roleId, role, actions },
      { kind: 'replace_role_key', roleId, key: preset.device },
    ],
  });
  return transaction.ok ? planned({ transaction: transaction.value, preset: next }) : transaction;
}
