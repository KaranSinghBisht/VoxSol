import type { Address } from '@solana/kit';
import type { PlannedTransaction } from '@voxsol/allowance';
import type { ComputeBudget } from '@voxsol/solana/check';
import { associatedTokenAddress } from '@voxsol/solana/observe';
import type { ExactResult } from '@/features/chain/simulate-exact';
import { ALLOWANCE_TOKENS } from '../constants';
import { FRESH_PERMIT_MS, gateCode, type ExitOperation, type GateCode } from './constants';
import { leftBehindOf, operationOf, removedIds } from './effects';
import { compileExit, type CompiledExit } from './finalize';
import { judgeExit, type Judged } from './judge';
import { issuePermit, type AllowancePermit } from './permit';
import { staticCheck } from './static-check';
import type { PermitSummary } from './summary';
import type { AllowanceChain, ExitDeps, ExitFacts } from './types';

export type ExitResult =
  | { readonly ok: true; readonly permit: AllowancePermit }
  | { readonly ok: false; readonly code: GateCode };

type Passed = Extract<ExactResult, { ok: true }>;

async function sessionAccounts(session: Address): Promise<Address[]> {
  const accounts: Address[] = [];
  for (const token of ALLOWANCE_TOKENS) {
    accounts.push(await associatedTokenAddress(session, token.mint));
  }
  return accounts;
}

async function simulate(
  facts: ExitFacts,
  compiled: CompiledExit,
  budget: ComputeBudget,
  chain: AllowanceChain,
): Promise<{ ok: true; value: Passed } | { ok: false; code: GateCode }> {
  const exact = await chain.simulateExact({
    transaction: compiled.decoded,
    computeBudget: budget,
    wallet: facts.session,
    userTokenAccounts: await sessionAccounts(facts.session),
    config: facts.account.config,
  });
  if (!exact.ok) return { ok: false, code: gateCode(exact.reason) };
  return { ok: true, value: exact };
}

function summaryOf(
  facts: ExitFacts,
  planned: PlannedTransaction,
  operation: ExitOperation,
  continues: boolean,
  judged: Judged,
  exact: Passed,
  nowMs: number,
): PermitSummary {
  return {
    operation,
    config: facts.account.config,
    signer: facts.session,
    observed: exact.observed,
    feeLamports: judged.fee,
    leftBehind: leftBehindOf(planned.effects),
    stuck: operation === 'stop' ? [] : (facts.balances?.stuck ?? []),
    staleAtMs: nowMs + FRESH_PERMIT_MS,
    removedRoleIds: removedIds(planned.effects),
    remainingRoleIds: judged.kept.filter((id) => id !== 0),
    rentTo: judged.rentTo,
    continues,
  };
}

/**
 * Compile, refuse a transaction the static checks do not allow, simulate
 * that exact transaction, then judge it. A permit exists only after that.
 */
export async function commitExit(
  facts: ExitFacts,
  planned: PlannedTransaction,
  { chain, now }: ExitDeps,
  continues: boolean,
  nowMs: number,
): Promise<ExitResult> {
  const operation = operationOf(planned.effects);
  if (operation === null) return { ok: false, code: 'invalid_input' };
  const compiled = await compileExit(planned, chain);
  if (!compiled.ok) return compiled;
  const checked = staticCheck(compiled.value.decoded, facts.session, operation);
  if (!checked.ok) return checked;
  const exact = await simulate(facts, compiled.value, checked.budget, chain);
  if (!exact.ok) return exact;
  const judged = await judgeExit(facts, planned, operation, exact.value, chain);
  if (!judged.ok) return judged;
  const summary = summaryOf(facts, planned, operation, continues, judged.value, exact.value, nowMs);
  return {
    ok: true,
    permit: issuePermit({
      summary,
      wire: compiled.value.bytes,
      messageBytes: compiled.value.messageBytes,
      operation,
      signer: facts.session,
      config: facts.account.config,
      now,
      mintedAtMs: nowMs,
      lastValidBlockHeight: compiled.value.lastValidBlockHeight,
    }),
  };
}
