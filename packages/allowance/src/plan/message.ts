// Turns a list of instructions into one planned transaction: the two
// compute-budget instructions every real send carries, the fee payer, lookup
// tables when given, and a hard refusal above 1,232 bytes or 64 accounts.
// Signer objects are stripped from every account, so a plan carries public
// keys only; the caller attaches its own signers when it signs.

import {
  appendTransactionMessageInstructions,
  compressTransactionMessageUsingAddressLookupTables,
  createTransactionMessage,
  getTransactionMessageSize,
  isSolanaError,
  pipe,
  setTransactionMessageFeePayer,
  SOLANA_ERROR__TRANSACTION__TOO_MANY_ACCOUNT_ADDRESSES,
  type AccountLookupMeta,
  type AccountMeta,
  type Address,
  type AddressesByLookupTableAddress,
  type Instruction,
} from '@solana/kit';

import { u32, u64 } from '../bytes';
import {
  planned,
  refused,
  TRANSACTION_SIZE_LIMIT,
  type PlannedEffect,
  type PlannedTransaction,
  type PlanResult,
  type PlanSignerKind,
} from './types';

export const COMPUTE_BUDGET_PROGRAM_ADDRESS =
  'ComputeBudget111111111111111111111111111111' as Address;

/** The most compute units a transaction may ask for. */
export const MAX_COMPUTE_UNIT_LIMIT = 1_400_000;

export interface ComputeBudgetInput {
  /** Compute units the transaction may use, 1 to 1,400,000. */
  readonly unitLimit: number;
  /** Priority fee in micro-lamports per unit; 0 for none. */
  readonly unitPrice: bigint;
}

/** SetComputeUnitLimit (u8 2, u32) and SetComputeUnitPrice (u8 3, u64). */
export function computeBudgetInstructions(budget: ComputeBudgetInput): Instruction[] {
  return [
    {
      programAddress: COMPUTE_BUDGET_PROGRAM_ADDRESS,
      data: Uint8Array.from([2, ...u32(budget.unitLimit)]),
    },
    {
      programAddress: COMPUTE_BUDGET_PROGRAM_ADDRESS,
      data: Uint8Array.from([3, ...u64(budget.unitPrice)]),
    },
  ];
}

function plainMeta(meta: AccountMeta | AccountLookupMeta): AccountMeta | AccountLookupMeta {
  if ('lookupTableAddress' in meta) {
    return meta;
  }
  return { address: meta.address, role: meta.role };
}

/** The same instruction with bare account metas: no signer objects. */
export function withoutSigners(instruction: Instruction): Instruction {
  const accounts = instruction.accounts?.map(plainMeta);
  return accounts === undefined ? instruction : { ...instruction, accounts };
}

export interface TransactionParts {
  readonly signer: { readonly kind: PlanSignerKind; readonly address: Address };
  readonly instructions: readonly Instruction[];
  readonly effects: readonly PlannedEffect[];
  readonly computeBudget: ComputeBudgetInput;
  readonly lookupTables?: AddressesByLookupTableAddress;
}

function sizeOf(message: Parameters<typeof getTransactionMessageSize>[0]): PlanResult<number> {
  try {
    return planned(getTransactionMessageSize(message));
  } catch (error: unknown) {
    if (isSolanaError(error, SOLANA_ERROR__TRANSACTION__TOO_MANY_ACCOUNT_ADDRESSES)) {
      return refused('too_many_accounts');
    }
    throw error;
  }
}

/** Instructions and what they do, kept together so they can be packed into transactions. */
export interface Segment {
  readonly instructions: readonly Instruction[];
  readonly effects: readonly PlannedEffect[];
}

export function joinSegments(segments: readonly Segment[]): Segment {
  return {
    instructions: segments.flatMap((s) => s.instructions),
    effects: segments.flatMap((s) => s.effects),
  };
}

type PackParts = Omit<TransactionParts, 'instructions' | 'effects'>;

/**
 * Packs segments, in order, into as few transactions as fit: each segment
 * joins the transaction before it if the two fit together, and starts a new
 * one otherwise. A segment too large on its own is refused.
 */
export function packSegments(
  parts: PackParts,
  segments: readonly Segment[],
): PlanResult<PlannedTransaction[]> {
  const out: PlannedTransaction[] = [];
  let current: Segment | null = null;
  for (const segment of segments) {
    const joined: Segment = current === null ? segment : joinSegments([current, segment]);
    if (current === null || planTransaction({ ...parts, ...joined }).ok) {
      current = joined;
      continue;
    }
    const done = planTransaction({ ...parts, ...current });
    if (!done.ok) {
      return done;
    }
    out.push(done.value);
    current = segment;
  }
  if (current !== null) {
    const last = planTransaction({ ...parts, ...current });
    if (!last.ok) {
      return last;
    }
    out.push(last.value);
  }
  return planned(out);
}

/** One planned transaction, or a refusal if it would not fit. */
export function planTransaction(parts: TransactionParts): PlanResult<PlannedTransaction> {
  const instructions = [
    ...computeBudgetInstructions(parts.computeBudget),
    ...parts.instructions.map(withoutSigners),
  ];
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(parts.signer.address, m),
    (m) => appendTransactionMessageInstructions(instructions, m),
    (m) => compressTransactionMessageUsingAddressLookupTables(m, parts.lookupTables ?? {}),
  );
  const size = sizeOf(message);
  if (!size.ok) {
    return size;
  }
  if (size.value > TRANSACTION_SIZE_LIMIT) {
    return refused('too_large', size.value);
  }
  return planned({ message, signer: parts.signer, size: size.value, effects: parts.effects });
}
