import 'server-only';
import type { TokenSymbol } from '@voxsol/intents/tokens';
import type { HistoryTransaction, TokenBalance } from '@/features/chain/server/server-history';

/** How one token's balances moved in a transaction: the wallet's, and everyone else's. */
export interface Deltas {
  /** The wallet's change, in base units: negative when it fell. */
  readonly wallet: bigint;
  /** Whether the transaction holds a balance of the wallet's for this token at all. */
  readonly touched: boolean;
  /** Other addresses whose balance fell, by how much. */
  readonly fell: ReadonlyMap<string, bigint>;
  /** Other addresses whose balance rose, by how much. */
  readonly rose: ReadonlyMap<string, bigint>;
}

function addTo(map: Map<string, bigint>, key: string, amount: bigint): void {
  map.set(key, (map.get(key) ?? 0n) + amount);
}

function deltasOf(changes: Map<string, bigint>, wallet: string, touched: boolean): Deltas {
  const fell = new Map<string, bigint>();
  const rose = new Map<string, bigint>();
  for (const [owner, change] of changes) {
    if (owner === wallet || change === 0n) continue;
    if (change < 0n) fell.set(owner, -change);
    else rose.set(owner, change);
  }
  return { wallet: changes.get(wallet) ?? 0n, touched, fell, rose };
}

/** Each owner's change in `mint` across the transaction's token accounts. */
function tokenDeltas(tx: HistoryTransaction, mint: string, wallet: string): Deltas {
  const byOwner = new Map<string, bigint>();
  let touched = false;
  const apply = (balances: readonly TokenBalance[], sign: bigint) => {
    for (const balance of balances) {
      if (balance.mint !== mint || balance.owner === null) continue;
      if (balance.owner === wallet) touched = true;
      addTo(byOwner, balance.owner, sign * balance.amount);
    }
  };
  apply(tx.preTokenBalances, -1n);
  apply(tx.postTokenBalances, 1n);
  return deltasOf(byOwner, wallet, touched);
}

/** Lamport changes, by account. */
function lamportDeltas(tx: HistoryTransaction, wallet: string): Deltas {
  const byAccount = new Map<string, bigint>();
  tx.accounts.forEach((account, index) => {
    addTo(byAccount, account, (tx.postBalances[index] ?? 0n) - (tx.preBalances[index] ?? 0n));
  });
  return deltasOf(byAccount, wallet, tx.accounts.includes(wallet));
}

function merged(a: ReadonlyMap<string, bigint>, b: ReadonlyMap<string, bigint>) {
  const sum = new Map(a);
  for (const [owner, amount] of b) addTo(sum, owner, amount);
  return sum;
}

/** A token's deltas. SOL counts native lamports and wrapped SOL together, as the portfolio does. */
export function deltasFor(
  tx: HistoryTransaction,
  token: TokenSymbol,
  wallet: string,
  mint: string,
): Deltas {
  if (token !== 'SOL') return tokenDeltas(tx, mint, wallet);
  const native = lamportDeltas(tx, wallet);
  const wrapped = tokenDeltas(tx, mint, wallet);
  return {
    wallet: native.wallet + wrapped.wallet,
    touched: native.touched || wrapped.touched,
    fell: merged(native.fell, wrapped.fell),
    rose: merged(native.rose, wrapped.rose),
  };
}

/** Whoever's change was largest, ties going to the address that sorts first. */
export function largestOf(changes: ReadonlyMap<string, bigint>): string | null {
  let best: [string, bigint] | null = null;
  for (const [owner, amount] of changes) {
    const better = best === null || amount > best[1] || (amount === best[1] && owner < best[0]);
    if (better) best = [owner, amount];
  }
  return best?.[0] ?? null;
}
