import type { Address } from '@solana/kit';
import type { ObservedAccount } from '@voxsol/solana/observe';
import type { LimitAmount } from '../limit-words';
import type { PermitSummary } from '../gate/summary';
import { DEVICE_FLOAT_LAMPORTS } from '../sizing';

/** The numbers an approval may show. They are read off the permit, not the plan. */
export interface ShownFigures {
  readonly fee: bigint;
  readonly leaves: readonly bigint[];
  readonly deposits: bigint;
  /** The device key's 0.01 SOL. It is not rent. A stop sends what is left of it home. */
  readonly float: bigint;
}

function nativeAmount(
  side: { readonly token: { readonly isNative: boolean; readonly amount: bigint } | null } | null,
): bigint {
  if (side?.token?.isNative !== true) return 0n;
  return side.token.amount;
}

/** The device key: an empty system account that gained exactly the float. */
function deviceFloat(account: ObservedAccount, signer: Address): boolean {
  const after = account.after;
  if (account.address === signer || after === null) return false;
  if (after.token !== null || after.dataLength !== 0) return false;
  const before = account.before?.lamports ?? 0n;
  return after.lamports - before === DEVICE_FLOAT_LAMPORTS;
}

/**
 * Lamports gained by the config, the allowance wallet and new token accounts.
 * A wrapped SOL account's token increase is the wrap, not rent. The signer's
 * own balance is not rent. The device key's float is not rent either.
 */
export function rentLamports(summary: PermitSummary): bigint {
  let rent = 0n;
  for (const account of summary.observed.accounts) {
    if (account.address === summary.signer || deviceFloat(account, summary.signer)) continue;
    const gained = (account.after?.lamports ?? 0n) - (account.before?.lamports ?? 0n);
    const kept = gained - (nativeAmount(account.after) - nativeAmount(account.before));
    if (kept > 0n) rent += kept;
  }
  return rent;
}

/** The device float shown on its own line. Zero when this step does not fund it. */
export function floatLamports(summary: PermitSummary): bigint {
  let float = 0n;
  for (const account of summary.observed.accounts) {
    if (deviceFloat(account, summary.signer)) float += DEVICE_FLOAT_LAMPORTS;
  }
  return float;
}

export function figuresFromPermit(summary: PermitSummary): ShownFigures {
  return {
    fee: summary.feeLamports,
    leaves: summary.observed.movements.map((movement) => movement.leaves),
    deposits: rentLamports(summary),
    float: floatLamports(summary),
  };
}

/** Keys whose amounts differ, so the sheet can say what changed and ask again. */
export function changedKeys(shown: ShownFigures, fresh: ShownFigures): readonly string[] {
  const keys: string[] = [];
  if (shown.fee !== fresh.fee) keys.push('fee');
  const leavesDiffer =
    shown.leaves.length !== fresh.leaves.length ||
    shown.leaves.some((amount, index) => amount !== fresh.leaves[index]);
  if (leavesDiffer) keys.push('leaves');
  if (shown.deposits !== fresh.deposits) keys.push('deposits');
  if (shown.float !== fresh.float) keys.push('float');
  return keys;
}

/** A limit as `limit-words` carries it: the amount, not a sentence about a window that does not exist yet. */
export function limitAmount(
  symbol: LimitAmount['symbol'],
  baseUnits: bigint,
  decimals: number,
): LimitAmount {
  return { symbol, baseUnits, decimals };
}
