import type { RawAccount } from '@voxsol/solana/observe';
import { SYSTEM_PROGRAM } from '@voxsol/solana/check';

/**
 * Lamports already at a wrapped-SOL address, beyond the rent it needs, become
 * wrapped SOL when the account is opened. The credit is the wrap plus this.
 * A missing account, or one that is already a token account, has no surplus.
 */
export function wrappedSurplus(before: RawAccount | null, rent: bigint): bigint {
  if (before === null || before.programOwner !== SYSTEM_PROGRAM || before.data.length !== 0) {
    return 0n;
  }
  return before.lamports > rent ? before.lamports - rent : 0n;
}

/** What the payer adds to open an account: its rent, less what already sits there. */
export function openingLamports(before: RawAccount | null, rent: bigint): bigint {
  if (before !== null && (before.programOwner !== SYSTEM_PROGRAM || before.data.length !== 0)) {
    return 0n;
  }
  const sitting = before?.lamports ?? 0n;
  return sitting >= rent ? 0n : rent - sitting;
}
