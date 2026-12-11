import type { Address } from '@solana/kit';
import {
  checkRootHome,
  checkRootLedger,
  checkRootStop,
  type PlannedTransaction,
} from '@voxsol/allowance';
import type { ExactResult } from '@/features/chain/simulate-exact';
import type { ExitOperation, GateCode } from './constants';
import { removedIds } from './effects';
import { claimerOf, expectedLedger } from './expected';
import type { AllowanceChain, ExitFacts } from './types';

type Passed = Extract<ExactResult, { ok: true }>;

export interface Judged {
  readonly fee: bigint;
  readonly kept: readonly number[];
  readonly rentTo: Address;
}

export type JudgeResult =
  { readonly ok: true; readonly value: Judged } | { readonly ok: false; readonly code: GateCode };

/**
 * The config check and the ledger read the same simulation. An exit does not
 * apply the SOL reserve: the reserve is for a later fee, and leaving is what
 * it was saved for. The ledger already bounds the fee, and the simulation
 * already shows the wallet can pay it.
 */
export async function judgeExit(
  facts: ExitFacts,
  planned: PlannedTransaction,
  operation: ExitOperation,
  exact: Passed,
  chain: Pick<AllowanceChain, 'getMinimumBalanceForRentExemption'>,
): Promise<JudgeResult> {
  const removed = removedIds(planned.effects);
  const config =
    operation === 'move_home'
      ? checkRootHome(exact.configBefore, exact.configAfter)
      : checkRootStop(exact.configBefore, exact.configAfter, removed);
  if (!config.ok) return { ok: false, code: config.reason };
  const expected = await expectedLedger(
    facts,
    operation,
    planned.effects,
    exact.before,
    exact.configBefore,
    chain,
  );
  if (typeof expected === 'string') return { ok: false, code: expected };
  const ledger = await checkRootLedger(exact.observed, expected);
  if (!ledger.ok) return { ok: false, code: ledger.reason };
  const named = claimerOf(exact.configBefore, facts.session);
  if (!named.ok) return { ok: false, code: named.code };
  return {
    ok: true,
    value: { fee: ledger.value.fee, kept: config.value.kept, rentTo: named.address },
  };
}
