import 'server-only';
import { TOKEN_SYMBOLS, tokenForMint, type TokenSymbol } from '@voxsol/intents/tokens';
import type { HistoryTransaction, TokenBalance } from '@/features/chain/server/server-history';

/** A beta token that arrived, in base units: 0 for a transfer of nothing. */
export interface IncomingLeg {
  readonly token: TokenSymbol;
  readonly amount: bigint;
}

/**
 * What a chain transaction is to the wallet:
 * - receive: beta tokens arrived and the wallet didn't sign. `sender` is the
 *   address whose balance of the first token fell most, or null when none
 *   fell (a transfer of nothing, or tokens minted to the wallet);
 * - own: the wallet signed it, so it is the user's own (a send or swap
 *   VoxSol's ledger lists, or one made elsewhere): never a receive;
 * - failed: it failed on chain and moved nothing;
 * - other_token: it moved only tokens outside the beta's;
 * - other: anything else, such as the wallet's balance falling without its
 *   signature. Not listed; the explorer has it.
 */
export type Classified =
  | {
      readonly kind: 'receive';
      readonly legs: readonly IncomingLeg[];
      readonly sender: string | null;
    }
  | { readonly kind: 'own' | 'failed' | 'other_token' | 'other' };

/** A change in a balance, by address: the wallet's own and everyone else's. */
interface Deltas {
  readonly wallet: bigint;
  readonly touched: boolean;
  /** Other addresses whose balance fell, by how much. */
  readonly fell: ReadonlyMap<string, bigint>;
}

function addTo(map: Map<string, bigint>, key: string, amount: bigint): void {
  map.set(key, (map.get(key) ?? 0n) + amount);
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

function deltasOf(changes: Map<string, bigint>, wallet: string, touched: boolean): Deltas {
  const fell = new Map<string, bigint>();
  for (const [owner, change] of changes)
    if (owner !== wallet && change < 0n) fell.set(owner, -change);
  return { wallet: changes.get(wallet) ?? 0n, touched, fell };
}

/** SOL counts native lamports and wrapped SOL together, as the portfolio does. */
function deltasFor(tx: HistoryTransaction, token: TokenSymbol, wallet: string, mint: string) {
  if (token !== 'SOL') return tokenDeltas(tx, mint, wallet);
  const native = lamportDeltas(tx, wallet);
  const wrapped = tokenDeltas(tx, mint, wallet);
  const fell = new Map(native.fell);
  for (const [owner, amount] of wrapped.fell) addTo(fell, owner, amount);
  return {
    wallet: native.wallet + wrapped.wallet,
    touched: native.touched || wrapped.touched,
    fell,
  };
}

/** Whoever's balance fell most, ties going to the address that sorts first. */
function largestFall(fell: ReadonlyMap<string, bigint>): string | null {
  let best: [string, bigint] | null = null;
  for (const [owner, amount] of fell) {
    const better = best === null || amount > best[1] || (amount === best[1] && owner < best[0]);
    if (better) best = [owner, amount];
  }
  return best?.[0] ?? null;
}

/** Whether the wallet holds an account of a token outside the beta's in this transaction. */
function touchesOtherTokens(tx: HistoryTransaction, wallet: string): boolean {
  return [...tx.preTokenBalances, ...tx.postTokenBalances].some(
    (balance) => balance.owner === wallet && tokenForMint(balance.mint) === null,
  );
}

/**
 * Reads one finalized transaction for `wallet`. Amounts come from the
 * balances before and after, never from instruction data, so a transfer
 * made through another program counts the same. `mints` is the registry's.
 */
export function classifyTransaction(
  tx: HistoryTransaction,
  wallet: string,
  mints: Readonly<Record<TokenSymbol, string>>,
): Classified {
  if (tx.accounts.slice(0, tx.signerCount).includes(wallet)) return { kind: 'own' };
  if (tx.failed) return { kind: 'failed' };
  const changes = TOKEN_SYMBOLS.map((token) => ({
    token,
    ...deltasFor(tx, token, wallet, mints[token]),
  }));
  if (changes.some((change) => change.wallet < 0n)) return { kind: 'other' };
  const arrived = changes.filter((change) => change.wallet > 0n);
  if (arrived.length > 0) {
    const legs = arrived.map(({ token, wallet: amount }) => ({ token, amount }));
    const senders = new Set(arrived.map((change) => largestFall(change.fell)));
    const [sender] = senders;
    return { kind: 'receive', legs, sender: senders.size === 1 ? (sender ?? null) : null };
  }
  if (touchesOtherTokens(tx, wallet)) return { kind: 'other_token' };
  // Nothing arrived: a transfer of nothing. Named by a beta token account it touched, else SOL.
  const token = changes.find((change) => change.token !== 'SOL' && change.touched)?.token ?? 'SOL';
  return { kind: 'receive', legs: [{ token, amount: 0n }], sender: null };
}
