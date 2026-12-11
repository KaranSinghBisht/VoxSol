import {
  ASSOCIATED_TOKEN_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
  checkInstructions,
  type ComputeBudget,
} from '@voxsol/solana/check';
import { SWIG_PROGRAM_ADDRESS, decodeSignV2 } from '@voxsol/allowance';
import type { Address } from '@solana/kit';
import type { DecodedTransaction } from '@voxsol/solana/decode';
import { PASSKEY_PRIORITY_FEE, gateCode, type ExitOperation, type GateCode } from './constants';

const STOP_PROGRAMS: ReadonlySet<Address> = new Set([COMPUTE_BUDGET_PROGRAM, SWIG_PROGRAM_ADDRESS]);
const HOME_PROGRAMS: ReadonlySet<Address> = new Set([
  COMPUTE_BUDGET_PROGRAM,
  ASSOCIATED_TOKEN_PROGRAM,
  SWIG_PROGRAM_ADDRESS,
]);

export type StaticResult =
  | { readonly ok: true; readonly budget: ComputeBudget }
  | { readonly ok: false; readonly code: GateCode };

function signerProblem(tx: DecodedTransaction, session: Address): GateCode | null {
  if (tx.feePayer !== session) return 'fee_payer';
  if (tx.signers.length !== 1) return 'extra_signer';
  const signer = tx.signers[0];
  if (signer === undefined || signer.address !== session) return 'extra_signer';
  if (signer.signed) return 'signature_present';
  return null;
}

function programProblem(tx: DecodedTransaction, operation: ExitOperation): GateCode | null {
  const allowed = operation === 'stop' ? STOP_PROGRAMS : HOME_PROGRAMS;
  let swig = false;
  for (const instruction of tx.instructions) {
    if (!allowed.has(instruction.programAddress)) return 'program_not_allowed';
    if (instruction.programAddress === SWIG_PROGRAM_ADDRESS) swig = true;
  }
  return swig ? null : 'malformed_transaction';
}

function budgetOf(tx: DecodedTransaction): { budget: ComputeBudget } | GateCode {
  const instructions = tx.instructions.filter(
    (instruction) => instruction.programAddress === COMPUTE_BUDGET_PROGRAM,
  );
  const checked = checkInstructions({ ...tx, instructions }, 'send');
  if (!checked.ok) return gateCode(checked.reason);
  if (checked.value.computeBudget.priorityFee > PASSKEY_PRIORITY_FEE) return 'fee_too_high';
  return { budget: checked.value.computeBudget };
}

function innerProblem(tx: DecodedTransaction): GateCode | null {
  for (const instruction of tx.instructions) {
    if (instruction.programAddress !== SWIG_PROGRAM_ADDRESS) continue;
    const decoded = decodeSignV2(instruction);
    if (!decoded.ok) {
      if (decoded.reason === 'not_sign_v2') continue;
      return 'malformed_transaction';
    }
    const foreign = decoded.value.inner.some(
      (inner) => inner.programAddress !== TOKEN_PROGRAM && inner.programAddress !== SYSTEM_PROGRAM,
    );
    if (foreign) return 'inner_program';
  }
  return null;
}

/**
 * Who pays, which programs, the priority fee, and what SignV2 will run.
 * All of this is decided before `simulateExact` is called.
 */
export function staticCheck(
  tx: DecodedTransaction,
  session: Address,
  operation: ExitOperation,
): StaticResult {
  const signer = signerProblem(tx, session);
  if (signer !== null) return { ok: false, code: signer };
  const programs = programProblem(tx, operation);
  if (programs !== null) return { ok: false, code: programs };
  const budget = budgetOf(tx);
  if (typeof budget === 'string') return { ok: false, code: budget };
  const inner = innerProblem(tx);
  if (inner !== null) return { ok: false, code: inner };
  return { ok: true, budget: budget.budget };
}
