import type { Address } from '@solana/kit';
import {
  checkRootLedger,
  checkStoredCaps,
  matchesSetupStep,
  type AllowancePreset,
  type PlannedTransaction,
  type SetupInput,
  type SetupStepRoles,
} from '@voxsol/allowance';
import { checkSolReserve, simulatedSolSpend } from '@/features/limits/sol-reserve';
import { configBytesOf } from '../setup/config-bytes';
import { earlierFees } from '../setup/reserve';
import { gateCode, type GateCode } from './constants';
import { expectedSetupStep } from './setup-expected';
import type { SetupPassed } from './setup-simulate';
import type { AllowanceChain } from './types';

export interface SetupJudged {
  readonly fee: bigint;
  readonly remainingRoleIds: readonly number[];
}

export type SetupJudgeResult =
  | { readonly ok: true; readonly value: SetupJudged }
  | { readonly ok: false; readonly code: GateCode };

function reserveCode(reason: 'sol_reserve' | 'fee_over_cap' | 'fee_short'): GateCode {
  return reason === 'sol_reserve' ? 'sol_reserve' : 'fee_too_high';
}

/**
 * At the first step, SOL still has to pay for the rest of the setup: the
 * rent the config still has to grow by, and a fee for every later transaction.
 * This step's own fee stays in the spend and may come out of the reserve.
 * A direct commit of one transaction has no plan, so it does not look ahead.
 */
async function laterOutgoing(
  step: number,
  transactions: readonly PlannedTransaction[] | undefined,
  configAfter: Uint8Array,
  chain: Pick<AllowanceChain, 'getMinimumBalanceForRentExemption'>,
): Promise<bigint | null> {
  if (step !== 0 || transactions === undefined || transactions.length < 2) return 0n;
  const now = await chain.getMinimumBalanceForRentExemption(configAfter.length);
  const final = await chain.getMinimumBalanceForRentExemption(configBytesOf(transactions));
  if (!now.ok || !final.ok) return null;
  const growth = final.value > now.value ? final.value - now.value : 0n;
  return growth + earlierFees(transactions.length);
}

function roleIds(roles: { readonly trade: number | null; readonly pay: number | null }): number[] {
  const ids: number[] = [];
  if (roles.trade !== null) ids.push(roles.trade);
  if (roles.pay !== null) ids.push(roles.pay);
  return ids;
}

async function judgeBody(input: {
  readonly preset: AllowancePreset;
  readonly roles: SetupStepRoles;
  readonly planned: PlannedTransaction;
  readonly setup: SetupInput;
  readonly config: Address;
  readonly wallet: Address;
  readonly exact: SetupPassed;
  readonly chain: Pick<AllowanceChain, 'getMinimumBalanceForRentExemption'>;
  readonly step: number;
  readonly planTransactions?: readonly PlannedTransaction[];
}): Promise<SetupJudgeResult> {
  const matched = await matchesSetupStep(input.exact.configAfter, input.preset, input.roles);
  if (!matched.ok) return { ok: false, code: gateCode(matched.difference.code) };
  const stored = checkStoredCaps(input.exact.configAfter);
  if (!stored.ok) return { ok: false, code: gateCode(stored.difference.code) };
  const expected = await expectedSetupStep({
    planned: input.planned,
    setup: input.setup,
    config: input.config,
    wallet: input.wallet,
    before: input.exact.before,
    after: input.exact.after,
    chain: input.chain,
  });
  if (expected === null) return { ok: false, code: 'chain_unavailable' };
  const ledger = await checkRootLedger(input.exact.observed, expected);
  if (!ledger.ok) return { ok: false, code: gateCode(ledger.reason) };
  const spend = simulatedSolSpend(
    input.exact.observed.wallet.lamportsBefore,
    input.exact.observed.wallet.lamportsAfter,
    ledger.value.fee,
  );
  const extra = await laterOutgoing(
    input.step,
    input.planTransactions,
    input.exact.configAfter,
    input.chain,
  );
  if (extra === null) return { ok: false, code: 'chain_unavailable' };
  const reserve = checkSolReserve({ ...spend, outgoing: spend.outgoing + extra });
  if (!reserve.ok) return { ok: false, code: reserveCode(reserve.reason) };
  return { ok: true, value: { fee: ledger.value.fee, remainingRoleIds: roleIds(matched.roles) } };
}

/**
 * The preset, the stored counters and the ledger all read this one
 * simulation. A throw from any of them is a refusal, not a crash.
 */
export async function judgeSetup(input: {
  readonly preset: AllowancePreset;
  readonly roles: SetupStepRoles;
  readonly planned: PlannedTransaction;
  readonly setup: SetupInput;
  readonly config: Address;
  readonly wallet: Address;
  readonly exact: SetupPassed;
  readonly chain: Pick<AllowanceChain, 'getMinimumBalanceForRentExemption'>;
  readonly step: number;
  readonly planTransactions?: readonly PlannedTransaction[];
}): Promise<SetupJudgeResult> {
  try {
    return await judgeBody(input);
  } catch {
    return { ok: false, code: 'invalid_expected' };
  }
}
