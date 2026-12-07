import { passes, refuse, type Checked } from '../refusal';
import type { IdentifiedInstruction } from './allowlist';

/** The most compute units a transaction can ask for. */
export const MAX_COMPUTE_UNIT_LIMIT = 1_400_000;

/** One lamport is a million micro-lamports, the unit of the compute unit price. */
const MICRO_LAMPORTS_PER_LAMPORT = 1_000_000n;

/** The compute budget a transaction sets, and the priority fee it implies. */
export interface ComputeBudget {
  /** The compute unit limit, or null when the transaction sets none. */
  readonly unitLimit: number | null;
  /** Micro-lamports per compute unit; 0 when the transaction sets no price. */
  readonly unitPrice: bigint;
  /** What the price costs at the limit, in lamports, rounded up as the runtime does. */
  readonly priorityFee: bigint;
}

function view(data: Uint8Array): DataView {
  return new DataView(data.buffer, data.byteOffset, data.byteLength);
}

function only(
  instructions: readonly IdentifiedInstruction[],
  kind: IdentifiedInstruction['kind'],
): Checked<IdentifiedInstruction | null> {
  const found = instructions.filter((instruction) => instruction.kind === kind);
  if (found.length > 1) return refuse('compute_budget_invalid');
  return passes(found[0] ?? null);
}

/**
 * Reads the compute budget from recognized instructions. At most one limit
 * and one price; a limit above 1,400,000 units, or a price without a limit,
 * is refused: without an explicit limit the runtime's default decides the
 * priority fee, and the fee could no longer be checked exactly.
 */
export function computeBudgetOf(
  instructions: readonly IdentifiedInstruction[],
): Checked<ComputeBudget> {
  const limitInstruction = only(instructions, 'compute_budget.set_compute_unit_limit');
  const priceInstruction = only(instructions, 'compute_budget.set_compute_unit_price');
  if (!limitInstruction.ok) return limitInstruction;
  if (!priceInstruction.ok) return priceInstruction;
  const unitLimit =
    limitInstruction.value === null ? null : view(limitInstruction.value.data).getUint32(1, true);
  const unitPrice =
    priceInstruction.value === null ? 0n : view(priceInstruction.value.data).getBigUint64(1, true);
  if (unitLimit !== null && unitLimit > MAX_COMPUTE_UNIT_LIMIT) {
    return refuse('compute_budget_invalid');
  }
  if (unitPrice > 0n && unitLimit === null) return refuse('compute_budget_invalid');
  const product = BigInt(unitLimit ?? 0) * unitPrice;
  const priorityFee = (product + MICRO_LAMPORTS_PER_LAMPORT - 1n) / MICRO_LAMPORTS_PER_LAMPORT;
  return passes({ unitLimit, unitPrice, priorityFee });
}
