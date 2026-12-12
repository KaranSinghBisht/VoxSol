import type { Address } from '@solana/kit';
import {
  planMoveHome,
  planStopAi,
  type HomeInput,
  type PlannedTransaction,
  type PlanResult,
  type StopInput,
} from '@voxsol/allowance';
import { EXIT_COMPUTE } from '../budget';

export interface StopRequest {
  readonly config: Address;
  readonly session: Address;
  readonly roleIds: readonly number[];
  readonly rentClaimer: Address | null;
}

export interface HomeToken {
  readonly mint: Address;
  readonly decimals: number;
  readonly amount: bigint;
}

export interface HomeRequest {
  readonly config: Address;
  readonly session: Address;
  readonly rentClaimer: Address | null;
  readonly tokens: readonly HomeToken[];
  readonly unwrapSol: boolean;
  readonly closeTokenAccounts: boolean;
  readonly walletLamports: bigint;
  readonly rentExemptMinimum: bigint;
}

/** Swig sends rent freed inside SignV2 to the claimer. Another claimer cannot unwrap or close. */
export function claimerIsOther(claimer: Address | null, session: Address): boolean {
  return claimer !== null && claimer !== session;
}

/** At most four roles in one transaction. The rest stay until another Stop. */
export function planEmergencyStop(request: StopRequest): PlanResult<PlannedTransaction> {
  const roleIds = request.roleIds.filter((id) => id > 0).slice(0, 4);
  if (roleIds.length === 0) return { ok: false, refusal: { code: 'nothing_to_do' } };
  const input: StopInput = {
    config: request.config,
    by: 'main',
    key: request.session,
    roleIds,
    rentClaimer: request.rentClaimer,
    computeBudget: EXIT_COMPUTE,
  };
  return planStopAi(input);
}

export function rolesRemain(request: StopRequest): boolean {
  return request.roleIds.filter((id) => id > 0).length > 4;
}

function homeInput(request: HomeRequest): HomeInput {
  const blocked = claimerIsOther(request.rentClaimer, request.session);
  return {
    config: request.config,
    main: request.session,
    tokens: request.tokens.map((token) => ({
      mint: token.mint,
      decimals: token.decimals,
      amount: token.amount,
    })),
    unwrapSol: request.unwrapSol && !blocked,
    closeTokenAccounts: request.closeTokenAccounts && !blocked,
    walletLamports: request.walletLamports,
    rentExemptMinimum: request.rentExemptMinimum,
    computeBudget: EXIT_COMPUTE,
  };
}

export function planEmergencyHome(request: HomeRequest): Promise<PlanResult<PlannedTransaction>> {
  return planMoveHome(homeInput(request));
}
