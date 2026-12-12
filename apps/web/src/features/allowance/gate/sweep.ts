import { getTransferSolInstruction } from '@solana-program/system';
import {
  appendTransactionMessageInstructions,
  createNoopSigner,
  createTransactionMessage,
  pipe,
  setTransactionMessageFeePayerSigner,
  type Address,
} from '@solana/kit';
import type { PlannedTransaction } from '@voxsol/allowance';
import type { ComputeBudget } from '@voxsol/solana/check';
import { FRESH_PERMIT_MS, gateCode, type GateCode } from './constants';
import { compileExit } from './finalize';
import { issuePermit, type AllowancePermit } from './permit';
import type { PermitSummary } from './summary';
import { checkSweepStatic, judgeSweep, SWEEP_FEE } from './sweep-check';
import type { ExitDeps } from './types';

/** No compute-budget instruction, so the priority fee is zero and the limit is unset. */
const SWEEP_BUDGET: ComputeBudget = { unitLimit: null, unitPrice: 0n, priorityFee: 0n };

export interface SweepInput {
  readonly device: Address;
  /** The wallet the float comes home to. */
  readonly main: Address;
  /** Lamports on the device key, read before this attempt. */
  readonly balance: bigint;
  /** The allowance this sweep belongs to. It is not closed. */
  readonly config: Address;
}

export type SweepResult =
  | { readonly ok: true; readonly permit: AllowancePermit }
  | { readonly ok: false; readonly code: GateCode };

function plannedSweep(device: Address, main: Address, amount: bigint): PlannedTransaction {
  const source = createNoopSigner(device);
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (draft) => setTransactionMessageFeePayerSigner(source, draft),
    (draft) =>
      appendTransactionMessageInstructions(
        [getTransferSolInstruction({ source, destination: main, amount })],
        draft,
      ),
  );
  return { message, signer: { kind: 'device', address: device }, size: 1, effects: [] };
}

function summaryOf(
  input: SweepInput,
  observed: PermitSummary['observed'],
  amount: bigint,
  nowMs: number,
): PermitSummary {
  return {
    operation: 'sweep',
    config: input.config,
    signer: input.device,
    observed,
    feeLamports: SWEEP_FEE,
    leftBehind: [],
    stuck: [],
    staleAtMs: nowMs + FRESH_PERMIT_MS,
    removedRoleIds: [],
    remainingRoleIds: [],
    rentTo: input.main,
    continues: false,
  };
}

/**
 * One gate operation: the device key pays its whole balance, less the fee,
 * to the main wallet. A permit exists only after the static check, the
 * simulation, and the judge. The passkey is not asked again.
 */
export async function gateSweep(input: SweepInput, deps: ExitDeps): Promise<SweepResult> {
  if (input.device === input.main) return { ok: false, code: 'sweep_destination' };
  if (input.balance <= SWEEP_FEE) return { ok: false, code: 'sweep_remainder' };
  const amount = input.balance - SWEEP_FEE;
  const compiled = await compileExit(plannedSweep(input.device, input.main, amount), deps.chain);
  if (!compiled.ok) return compiled;
  const shape = checkSweepStatic(compiled.value.decoded, input.device, input.main, input.balance);
  if (!shape.ok) return shape;
  const exact = await deps.chain.simulateExact({
    transaction: compiled.value.decoded,
    computeBudget: SWEEP_BUDGET,
    wallet: input.main,
    userTokenAccounts: [],
    config: input.config,
  });
  if (!exact.ok) return { ok: false, code: gateCode(exact.reason) };
  const judged = judgeSweep(exact.observed, input.device, shape.amount);
  if (!judged.ok) return judged;
  const nowMs = deps.now();
  return {
    ok: true,
    permit: issuePermit({
      summary: summaryOf(input, exact.observed, shape.amount, nowMs),
      wire: compiled.value.bytes,
      messageBytes: compiled.value.messageBytes,
      operation: 'sweep',
      signer: input.device,
      config: input.config,
      now: deps.now,
      mintedAtMs: nowMs,
      lastValidBlockHeight: compiled.value.lastValidBlockHeight,
    }),
  };
}
