import 'server-only';
import { TOKEN_SYMBOLS, tokenForMint, type TokenSymbol } from '@voxsol/intents/tokens';
import type { HistoryTransaction } from '@/features/chain/server/server-history';
import { deltasFor, largestOf, type Deltas, type Sides } from './balance-changes';

/** A beta token that moved for the wallet, in base units: 0 for a transfer of nothing. */
export interface ChainLeg {
  readonly direction: 'in' | 'out';
  readonly token: TokenSymbol;
  readonly amount: bigint;
}

/**
 * What a chain transaction is to the wallet:
 * - receive: beta tokens arrived and nothing of the wallet's left, and the
 *   wallet didn't sign. `counterparty` is the address whose balance of the
 *   first token fell most, or null when none fell (a transfer of nothing, or
 *   tokens minted to the wallet);
 * - outside: something left the wallet in a transaction VoxSol's ledger
 *   doesn't have: one the wallet signed elsewhere (an exported key, another
 *   app), or a fall it didn't sign, such as a delegate draining it. Never
 *   hidden. `counterparty` is the address whose balance of the first token
 *   that left rose most; `fee` is the network fee when the wallet paid it;
 * - failed: it failed on chain and moved nothing but a fee;
 * - other_token: it moved only tokens outside the beta's.
 */
export type Classified =
  | {
      readonly kind: 'receive' | 'outside';
      readonly legs: readonly ChainLeg[];
      readonly counterparty: string | null;
      readonly fee: bigint | null;
    }
  | { readonly kind: 'failed' }
  | { readonly kind: 'other_token' };

/** One beta token's change in a transaction. */
export type Change = Deltas & { readonly token: TokenSymbol };

/** Each beta token's mint, from the registry. */
export type Mints = Readonly<Record<TokenSymbol, string>>;

/** How every beta token moved, seen from `sides.ours`. */
export function changesFor(tx: HistoryTransaction, sides: Sides, mints: Mints): Change[] {
  return TOKEN_SYMBOLS.map((token) => ({ token, ...deltasFor(tx, token, sides, mints[token]) }));
}

/** The tokens of the wallet's own token accounts in this transaction: null for one outside the beta's. */
function tokensNamed(tx: HistoryTransaction, wallet: string): ReadonlySet<TokenSymbol | null> {
  const own = [...tx.preTokenBalances, ...tx.postTokenBalances].filter(
    (balance) => balance.owner === wallet,
  );
  return new Set(own.map((balance) => tokenForMint(balance.mint)));
}

/** One address for every leg, or null when they name different ones. */
export function sameFor(changes: readonly Change[], pick: (change: Change) => string | null) {
  const named = new Set(changes.map(pick));
  const [only] = named;
  return named.size === 1 ? (only ?? null) : null;
}

/** A listed transaction: what it was, what moved, who was on the other side, and the fee paid. */
export type Listed = Extract<Classified, { readonly kind: 'receive' | 'outside' }>;

/**
 * Everything that moved for the wallet, the fee it paid put back into SOL
 * so the legs show only what was moved, and the fee apart.
 */
export function outside(
  tx: HistoryTransaction,
  changes: readonly Change[],
  wallet: string,
): Listed {
  const fee = tx.accounts[0] === wallet ? tx.fee : null;
  const legs = changes.flatMap((change): ChainLeg[] => {
    const amount = change.token === 'SOL' ? change.wallet + (fee ?? 0n) : change.wallet;
    if (amount === 0n) return [];
    return [
      {
        direction: amount < 0n ? 'out' : 'in',
        token: change.token,
        amount: amount < 0n ? -amount : amount,
      },
    ];
  });
  const left = changes.filter((change) =>
    legs.some((leg) => leg.direction === 'out' && leg.token === change.token),
  );
  return {
    kind: 'outside',
    legs,
    counterparty: sameFor(left, (change) => largestOf(change.rose)),
    fee,
  };
}

function received(changes: readonly Change[], tx: HistoryTransaction, wallet: string): Classified {
  const arrived = changes.filter((change) => change.wallet > 0n);
  if (arrived.length > 0) {
    const legs = arrived.map(({ token, wallet: amount }) => ({
      direction: 'in' as const,
      token,
      amount,
    }));
    const counterparty = sameFor(arrived, (change) => largestOf(change.fell));
    return { kind: 'receive', legs, counterparty, fee: null };
  }
  const named = tokensNamed(tx, wallet);
  if (named.has(null)) return { kind: 'other_token' };
  // Nothing arrived: a transfer of nothing. Named by a beta token account it touched, else SOL.
  const token = TOKEN_SYMBOLS.find((symbol) => symbol !== 'SOL' && named.has(symbol)) ?? 'SOL';
  return {
    kind: 'receive',
    legs: [{ direction: 'in', token, amount: 0n }],
    counterparty: null,
    fee: null,
  };
}

const NOBODY: ReadonlySet<string> = new Set();

/**
 * Reads one finalized transaction for `wallet`. Amounts come from the
 * balances before and after, never from instruction data, so a transfer
 * made through another program counts the same. `mints` is the registry's.
 * An address in `alsoOwn` is the user's too, so it is never named as the
 * other side. A transaction the ledger has never gets here (chain-reads.ts).
 */
export function classifyTransaction(
  tx: HistoryTransaction,
  wallet: string,
  mints: Mints,
  alsoOwn: ReadonlySet<string> = NOBODY,
): Classified {
  if (tx.failed) return { kind: 'failed' };
  const changes = changesFor(tx, { ours: new Set([wallet]), alsoOwn }, mints);
  const signed = tx.accounts.slice(0, tx.signerCount).includes(wallet);
  // The wallet's balance can fall without its signature: a delegate it approved can move it.
  if (signed || changes.some((change) => change.wallet < 0n)) return outside(tx, changes, wallet);
  return received(changes, tx, wallet);
}
