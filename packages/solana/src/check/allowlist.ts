import type { DecodedInstruction, DecodedTransaction } from '../decode/types';
import { passes, refuse, type Checked } from '../refusal';
import { computeBudgetOf, type ComputeBudget } from './compute-budget';
import { identifyInstruction, isKnownProgram, type InstructionKind } from './shapes';

/** The kinds of action a user approves. Each has its own short allowlist. */
export const APPROVED_ACTIONS = ['send', 'swap'] as const;

export type ApprovedAction = (typeof APPROVED_ACTIONS)[number];

const COMPUTE_BUDGET: readonly InstructionKind[] = [
  'compute_budget.set_compute_unit_limit',
  'compute_budget.set_compute_unit_price',
];

/**
 * The only top-level instructions each action may carry. Everything else is
 * refused, including by name: Token `Approve`, `ApproveChecked`,
 * `SetAuthority` and `Revoke`, System `Assign`, `AssignWithSeed` and
 * `Allocate`, every Token-2022 extension instruction, and every BPF loader
 * instruction (the loaders are not known programs at all).
 */
export const ALLOWED_INSTRUCTIONS: Readonly<Record<ApprovedAction, readonly InstructionKind[]>> = {
  send: [
    ...COMPUTE_BUDGET,
    'system.transfer',
    'token.transfer_checked',
    'token_2022.transfer_checked',
    'associated_token.create_idempotent',
  ],
  // What a Jupiter Swap V2 `/order` transaction carries: README.md lists the source of each.
  swap: [
    ...COMPUTE_BUDGET,
    'associated_token.create_idempotent',
    // Wrapping SOL into the wrapped SOL account, a gasless order's rent repayment, a tip.
    'system.transfer',
    'token.sync_native',
    // Unwrapping SOL at the end of a route.
    'token.close_account',
    'jupiter.route',
    'jupiter.shared_accounts_route',
    'jupiter.route_v2',
    'jupiter.shared_accounts_route_v2',
    'order_engine.fill',
  ],
};

/** A top-level instruction with the kind the allowlist recognized it as. */
export interface IdentifiedInstruction extends DecodedInstruction {
  readonly kind: InstructionKind;
}

function identify(
  instruction: DecodedInstruction,
  allowed: readonly InstructionKind[],
): Checked<IdentifiedInstruction> {
  const { programAddress, data, accounts } = instruction;
  if (!isKnownProgram(programAddress)) return refuse('program_not_allowed');
  const kind = identifyInstruction(programAddress, data, accounts);
  if (kind === null || !allowed.includes(kind)) return refuse('instruction_not_allowed');
  return passes({ ...instruction, kind });
}

/** A transaction whose every top-level instruction is on the allowlist. */
export interface AllowedInstructions {
  readonly instructions: readonly IdentifiedInstruction[];
  readonly computeBudget: ComputeBudget;
}

/**
 * Checks every top-level instruction against the allowlist for `action`: an
 * unknown program is `program_not_allowed`; an unknown instruction of a known
 * program, or one this action doesn't need, is `instruction_not_allowed`.
 * Instructions are recognized by their discriminator, their exact data length
 * where the layout is fixed, and their account count. Then the compute budget
 * must be one the fee can be computed from exactly (`compute_budget_invalid`).
 */
export function checkInstructions(
  transaction: DecodedTransaction,
  action: ApprovedAction,
): Checked<AllowedInstructions> {
  const allowed = ALLOWED_INSTRUCTIONS[action];
  const instructions: IdentifiedInstruction[] = [];
  for (const instruction of transaction.instructions) {
    const each = identify(instruction, allowed);
    if (!each.ok) return each;
    instructions.push(each.value);
  }
  const computeBudget = computeBudgetOf(instructions);
  if (!computeBudget.ok) return computeBudget;
  return passes({ instructions, computeBudget: computeBudget.value });
}
