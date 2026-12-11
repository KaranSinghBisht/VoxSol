import {
  planMoveHome,
  planStopAi,
  planStopAndHome,
  type HomeInput,
  type PlanResult,
  type PlannedTransaction,
  type StopInput,
} from '@voxsol/allowance';
import { PASSKEY_COMPUTE, gateCode, type GateCode } from './constants';
import type { AllowanceBalances } from '../balances';
import type { ExitChoices, ExitFacts } from './types';

export interface PlannedOk {
  readonly ok: true;
  readonly planned: PlannedTransaction;
  readonly continues: boolean;
}
export type PlannedExit = PlannedOk | { readonly ok: false; readonly code: GateCode };

const SHRINKABLE = new Set(['too_large', 'too_many_accounts']);

function removable(facts: ExitFacts): number[] {
  return facts.account.view.roles.map((role) => role.id).filter((id) => id !== 0);
}

function stopInput(facts: ExitFacts, roleIds: number[]): StopInput {
  return {
    config: facts.account.config,
    by: 'main',
    key: facts.session,
    roleIds,
    rentClaimer: facts.account.rentClaimer,
    computeBudget: PASSKEY_COMPUTE,
  };
}

/**
 * Swig refuses rent freed inside SignV2 that does not reach the claimer
 * (error 61). A claimer other than the main wallet cannot unwrap or close.
 * Wrapped SOL is unwrapped only when that account is on this read.
 */
function homeInput(facts: ExitFacts, balances: AllowanceBalances, choices: ExitChoices): HomeInput {
  const claimer = facts.account.rentClaimer;
  const claimerIsOther = claimer !== null && claimer !== facts.session;
  return {
    config: facts.account.config,
    main: facts.session,
    tokens: balances.tokens.map((token) => ({
      mint: token.mint,
      decimals: token.decimals,
      amount: token.amount,
    })),
    unwrapSol: !claimerIsOther && choices.unwrapSol && balances.wrappedSol !== null,
    closeTokenAccounts: !claimerIsOther && choices.closeTokenAccounts,
    walletLamports: balances.walletLamports,
    rentExemptMinimum: balances.rentExemptMinimum,
    computeBudget: PASSKEY_COMPUTE,
  };
}

async function shrink(
  ids: readonly number[],
  plan: (roleIds: number[]) => Promise<PlanResult<readonly PlannedTransaction[]>>,
): Promise<PlannedExit> {
  const capped = ids.slice(0, 4);
  let last: GateCode = 'too_large';
  for (let length = capped.length; length >= 1; length -= 1) {
    const result = await plan(capped.slice(0, length));
    if (result.ok) {
      const first = result.value[0];
      if (first === undefined) return { ok: false, code: 'nothing_to_do' };
      return {
        ok: true,
        planned: first,
        continues: result.value.length > 1 || length < ids.length,
      };
    }
    last = gateCode(result.refusal.code);
    if (!SHRINKABLE.has(result.refusal.code)) return { ok: false, code: last };
  }
  return { ok: false, code: last };
}

export function planStop(facts: ExitFacts): Promise<PlannedExit> {
  const ids = removable(facts);
  if (ids.length === 0) return Promise.resolve({ ok: false, code: 'nothing_to_do' });
  return shrink(ids, (roleIds) => {
    const result = planStopAi(stopInput(facts, roleIds));
    if (!result.ok) return Promise.resolve(result);
    return Promise.resolve({ ok: true as const, value: [result.value] });
  });
}

export async function planHome(facts: ExitFacts, choices: ExitChoices): Promise<PlannedExit> {
  const { balances } = facts;
  if (balances === null) return { ok: false, code: 'chain_unavailable' };
  const result = await planMoveHome(homeInput(facts, balances, choices));
  return result.ok
    ? { ok: true, planned: result.value, continues: false }
    : { ok: false, code: gateCode(result.refusal.code) };
}

/** Both at once; the stop alone, with more to come, when what the account holds couldn't be read. */
export async function planPacked(facts: ExitFacts, choices: ExitChoices): Promise<PlannedExit> {
  const ids = removable(facts);
  if (ids.length === 0) return planHome(facts, choices);
  const { balances } = facts;
  if (balances === null) {
    const stop = await planStop(facts);
    return stop.ok ? { ...stop, continues: true } : stop;
  }
  return shrink(ids, (roleIds) =>
    planStopAndHome({
      stop: stopInput(facts, roleIds),
      home: homeInput(facts, balances, choices),
    }),
  );
}
