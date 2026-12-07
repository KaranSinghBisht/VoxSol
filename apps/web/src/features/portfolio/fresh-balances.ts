import type { CurrencyCode } from './currencies';

/**
 * Wallets whose next portfolio read should skip the server's balance cache,
 * because a send from them just became final: otherwise a refresh could
 * show the balance from before the send for up to 15 seconds
 * (BALANCES_FRESH_MS in server/sources.ts). Kept in this page's memory
 * only; a reload reads fresh balances anyway once the cache has expired.
 */
const wanted = new Set<string>();

/** Asks for the next read of `address` to be fresh. */
export function requestFreshBalances(address: string): void {
  wanted.add(address);
}

/** Whether the next read of `address` should be fresh. */
export function wantsFreshBalances(address: string): boolean {
  return wanted.has(address);
}

/** A fresh read of `address` has arrived: later reads may use the cache again. */
export function freshBalancesRead(address: string): void {
  wanted.delete(address);
}

/** The portfolio's query: `fresh=1` while a fresh read of this wallet is wanted. */
export function holdingsQuery(address: string, currency: CurrencyCode, fresh: boolean): string {
  const query = new URLSearchParams({ address, currency });
  if (fresh) query.set('fresh', '1');
  return query.toString();
}
