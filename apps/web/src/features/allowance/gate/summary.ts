import type { Address } from '@solana/kit';
import type { LeftBehind } from '@voxsol/allowance';
import type { ObservedChange } from '@voxsol/solana/observe';
import type { StuckHolding } from '../balances';
import type { AllowanceOperation } from './constants';

/** What an exit screen can show. The bytes that will be signed are not on it. */
export interface PermitSummary {
  readonly operation: AllowanceOperation;
  readonly config: Address;
  readonly signer: Address;
  /** The simulation this permit was judged against. Screens describe this, not the plan. */
  readonly observed: ObservedChange;
  readonly feeLamports: bigint;
  readonly leftBehind: readonly LeftBehind[];
  /** Tokens that stay because they can't come home. Empty for a stop, which moves nothing. */
  readonly stuck: readonly StuckHolding[];
  /** Until when this permit itself may be signed, by the gate's clock. After it, a screen makes a new one. */
  readonly staleAtMs: number;
  readonly removedRoleIds: readonly number[];
  /** Role ids still on the account after this transaction, not counting the root. */
  readonly remainingRoleIds: readonly number[];
  /** Who receives rent this transaction frees. The session, when the account names nobody. */
  readonly rentTo: Address;
  /** True when a later transaction is still needed to finish the exit. */
  readonly continues: boolean;
}

/** Everything a person could notice about an exit, as text that two of them can be compared by. */
function shown(summary: PermitSummary): string {
  const { movements, deposits, closedAccounts, authorityChanges } = summary.observed;
  const { operation, config, signer, feeLamports, leftBehind, stuck, rentTo, continues } = summary;
  const { removedRoleIds, remainingRoleIds } = summary;
  return JSON.stringify(
    [
      [operation, config, signer, feeLamports, rentTo, continues],
      [removedRoleIds, remainingRoleIds, leftBehind, stuck],
      [movements, deposits, closedAccounts, authorityChanges],
    ],
    (_key, value: unknown) => (typeof value === 'bigint' ? value.toString() : value),
  );
}

/**
 * Whether two permits do and show the same: then the fresh one may be signed
 * on the strength of a sheet drawn from the other.
 */
export function sameExit(a: PermitSummary, b: PermitSummary): boolean {
  return shown(a) === shown(b);
}
