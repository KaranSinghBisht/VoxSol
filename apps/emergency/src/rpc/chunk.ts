import type { Address } from '@solana/kit';
import type { RawAccount } from '@voxsol/solana/observe';

/** PublicNode refuses more than 10 accounts in one getMultipleAccounts. */
export const ACCOUNTS_PER_CALL = 10;

export interface AccountSnapshot {
  readonly slot: bigint;
  readonly accounts: readonly (RawAccount | null)[];
}

export type ChunkRead = (addresses: readonly Address[]) => Promise<AccountSnapshot | null>;

function earlier(slot: bigint | null, next: bigint): bigint {
  return slot === null || next < slot ? next : slot;
}

/**
 * Reads every address, ten at a time. The slot is the oldest chunk, so the
 * page does not claim a newer slot than every account was read at. One bad
 * chunk fails the whole read.
 */
export async function readInChunks(
  read: ChunkRead,
  addresses: readonly Address[],
): Promise<AccountSnapshot | null> {
  const accounts: (RawAccount | null)[] = [];
  let slot: bigint | null = null;
  for (let start = 0; start < addresses.length; start += ACCOUNTS_PER_CALL) {
    const slice = addresses.slice(start, start + ACCOUNTS_PER_CALL);
    const got = await read(slice);
    if (got === null || got.accounts.length !== slice.length) return null;
    slot = earlier(slot, got.slot);
    accounts.push(...got.accounts);
  }
  return { slot: slot ?? 0n, accounts };
}
