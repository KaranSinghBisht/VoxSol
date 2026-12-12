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
  /**
   * What a spend sheet showed. Absent on an exit. The clock is not on it:
   * a fresh permit is the same only when these figures are.
   */
  readonly spend?: SpendShown;
}

/** The figures a spend sheet shows. A worse minimum is a different sheet. */
export interface SpendShown {
  readonly kind: 'pay' | 'trade';
  readonly roleId: number;
  readonly amount: bigint;
  readonly minimum: bigint;
  readonly inputMint: Address;
  readonly outputMint: Address;
  readonly contact: Address | null;
  readonly leftAfter: bigint;
  readonly risesAt: bigint | null;
  readonly held: bigint;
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
      summary.spend ?? null,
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

function depositLamports(summary: PermitSummary): bigint {
  const { intoOwnAccounts, openedForOthers, openedOwnAccounts } = summary.observed.deposits;
  const others = openedForOthers.reduce((sum, row) => sum + row.lamports, 0n);
  const own = openedOwnAccounts.reduce((sum, row) => sum + row.lamports, 0n);
  return intoOwnAccounts + others + own;
}

function inputLeaves(summary: PermitSummary): bigint | null {
  const mint = summary.spend?.inputMint;
  if (mint === undefined) return null;
  const row = summary.observed.movements.find((movement) => movement.mint === mint);
  return row === undefined ? null : row.leaves;
}

/** The sheet is `a`. A fresh swap may quote more out. It may not cost more. */
function sameTrade(a: PermitSummary, b: PermitSummary): boolean {
  const left = a.spend;
  const right = b.spend;
  if (left === undefined || right === undefined) return false;
  if (left.kind !== 'trade' || right.kind !== 'trade') return false;
  const same =
    left.amount === right.amount &&
    left.roleId === right.roleId &&
    left.inputMint === right.inputMint &&
    left.outputMint === right.outputMint &&
    left.contact === right.contact &&
    right.minimum >= left.minimum &&
    b.feeLamports <= a.feeLamports &&
    depositLamports(b) <= depositLamports(a);
  return same && inputLeaves(a) === inputLeaves(b);
}

/**
 * Whether a fresh spend permit shows the same money as the sheet. A payment
 * matches exactly. A swap may simulate a higher output, and a higher minimum,
 * and must not raise the fee, the deposit, or the amount leaving. `staleAtMs`
 * is not compared, so a young permit is not a reason to skip the new read.
 */
export function sameSpend(a: PermitSummary, b: PermitSummary): boolean {
  if (a.spend?.kind === 'trade' && b.spend?.kind === 'trade') return sameTrade(a, b);
  return a.spend !== undefined && b.spend !== undefined && shown(a) === shown(b);
}
