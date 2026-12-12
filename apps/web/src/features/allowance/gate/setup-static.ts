import type { Address } from '@solana/kit';
import { decodeSignV2, SWIG_PROGRAM_ADDRESS } from '@voxsol/allowance';
import {
  ASSOCIATED_TOKEN_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
  checkInstructions,
  type ComputeBudget,
} from '@voxsol/solana/check';
import type { DecodedTransaction } from '@voxsol/solana/decode';
import { PASSKEY_PRIORITY_FEE, gateCode, type GateCode } from './constants';

/** Programs a setup transaction may name. Anything else is refused before simulation. */
const SETUP_PROGRAMS: ReadonlySet<Address> = new Set([
  COMPUTE_BUDGET_PROGRAM,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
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

function programProblem(tx: DecodedTransaction): GateCode | null {
  let swig = false;
  for (const instruction of tx.instructions) {
    if (!SETUP_PROGRAMS.has(instruction.programAddress)) return 'program_not_allowed';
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

/** Setup is root instructions. A SignV2 here would be the device signing, which setup never does. */
function notDeviceSigned(tx: DecodedTransaction): GateCode | null {
  for (const instruction of tx.instructions) {
    if (instruction.programAddress !== SWIG_PROGRAM_ADDRESS) continue;
    const decoded = decodeSignV2(instruction);
    if (decoded.ok || decoded.reason !== 'not_sign_v2') return 'malformed_transaction';
  }
  return null;
}

/**
 * Who pays, which programs, and the priority fee. Decided before simulation,
 * so an extra program is `program_not_allowed` and not a failed simulation.
 */
export function setupStaticCheck(tx: DecodedTransaction, session: Address): StaticResult {
  const signer = signerProblem(tx, session);
  if (signer !== null) return { ok: false, code: signer };
  const programs = programProblem(tx);
  if (programs !== null) return { ok: false, code: programs };
  const budget = budgetOf(tx);
  if (typeof budget === 'string') return { ok: false, code: budget };
  const device = notDeviceSigned(tx);
  if (device !== null) return { ok: false, code: device };
  return { ok: true, budget: budget.budget };
}
