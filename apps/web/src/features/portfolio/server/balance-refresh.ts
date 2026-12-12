import 'server-only';

/**
 * Wallets whose next balance read should skip the cache. Set when this
 * server records the user's own send or swap as final, and consumed by
 * that one read. Kept in memory on this instance: a read served by another
 * instance still waits out the 15 second cache.
 */
const due = new Set<string>();

/**
 * More marks than this are dropped all at once. A mark only saves a wait of
 * up to 15 seconds, so losing them costs nothing, and the set cannot grow
 * without end on an instance that is never asked for those wallets.
 */
export const MAX_REFRESH_MARKS = 1000;

/** The next portfolio read of `address` skips the balance cache once. */
export function markBalanceRefresh(address: string): void {
  if (due.size >= MAX_REFRESH_MARKS) due.clear();
  due.add(address);
}

/** Whether this read of `address` skips the cache. One shot. */
export function takeBalanceRefresh(address: string): boolean {
  return due.delete(address);
}
