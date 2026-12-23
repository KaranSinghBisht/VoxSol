import 'server-only';
import type { TokenSymbol } from '@voxsol/intents/tokens';
import type { HistoryTransaction, TokenBalance } from '@/features/chain/server/server-history';

/** How one token's balances moved in a transaction: ours, and everyone else's. */
export interface Deltas {
  /** Our change, in base units: negative when it fell. */
  readonly wallet: bigint;
  /** Other addresses whose balance fell, by how much. */
  readonly fell: ReadonlyMap<string, bigint>;
  /** Other addresses whose balance rose, by how much. */
  readonly rose: ReadonlyMap<string, bigint>;
}

/** Whose change is read, and who is never the other side of it. */
export interface Sides {
  /** The addresses counted together as ours: one wallet, or several of one user's. */
  readonly ours: ReadonlySet<string>;
  /** The user's other accounts: neither ours here nor anyone else. */
  readonly alsoOwn: ReadonlySet<string>;
}

function addTo(map: Map<string, bigint>, key: string, amount: bigint): void {
  map.set(key, (map.get(key) ?? 0n) + amount);
}

function deltasOf(changes: Map<string, bigint>, sides: Sides): Deltas {
  const fell = new Map<string, bigint>();
  const rose = new Map<string, bigint>();
  let wallet = 0n;
  for (const [owner, change] of changes) {
    if (sides.ours.has(owner)) wallet += change;
    else if (change === 0n || sides.alsoOwn.has(owner)) continue;
    else if (change < 0n) fell.set(owner, -change);
    else rose.set(owner, change);
  }
  return { wallet, fell, rose };
}

/** Each owner's change in `mint` across the transaction's token accounts. */
function tokenDeltas(tx: HistoryTransaction, mint: string, sides: Sides): Deltas {
  const byOwner = new Map<string, bigint>();
  const apply = (balances: readonly TokenBalance[], sign: bigint) => {
    for (const balance of balances) {
      if (balance.mint !== mint || balance.owner === null) continue;
      addTo(byOwner, balance.owner, sign * balance.amount);
    }
  };
  apply(tx.preTokenBalances, -1n);
  apply(tx.postTokenBalances, 1n);
  return deltasOf(byOwner, sides);
}

/**
 * Lamport changes, by account. The accounts holding wrapped SOL are left
 * out: what is in them is counted with the tokens, by owner. Counted here
 * too, the token account would tie with the person who owns it, and could
 * be named as the other side in their place.
 */
function lamportDeltas(tx: HistoryTransaction, sides: Sides, wrappedMint: string): Deltas {
  const wrapped = new Set(
    [...tx.preTokenBalances, ...tx.postTokenBalances].flatMap((balance) =>
      balance.mint === wrappedMint && balance.owner !== null ? [balance.accountIndex] : [],
    ),
  );
  const byAccount = new Map<string, bigint>();
  tx.accounts.forEach((account, index) => {
    if (wrapped.has(index)) return;
    addTo(byAccount, account, (tx.postBalances[index] ?? 0n) - (tx.preBalances[index] ?? 0n));
  });
  return deltasOf(byAccount, sides);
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
  sides: Sides,
  mint: string,
): Deltas {
  if (token !== 'SOL') return tokenDeltas(tx, mint, sides);
  const native = lamportDeltas(tx, sides, mint);
  const wrapped = tokenDeltas(tx, mint, sides);
  return {
    wallet: native.wallet + wrapped.wallet,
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
