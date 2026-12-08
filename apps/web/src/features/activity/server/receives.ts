import 'server-only';
import { TOKEN_SYMBOLS, tokenForMint, type TokenSymbol } from '@voxsol/intents/tokens';
import type { HistoryTransaction } from '@/features/chain/server/server-history';
import { deltasFor, largestOf, type Deltas } from './balance-changes';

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

type Change = Deltas & { readonly token: TokenSymbol };

/** Whether the wallet holds an account of a token outside the beta's in this transaction. */
function touchesOtherTokens(tx: HistoryTransaction, wallet: string): boolean {
  return [...tx.preTokenBalances, ...tx.postTokenBalances].some(
    (balance) => balance.owner === wallet && tokenForMint(balance.mint) === null,
  );
}

/** One address for every leg, or null when they name different ones. */
function sameFor(changes: readonly Change[], pick: (change: Change) => string | null) {
  const named = new Set(changes.map(pick));
  const [only] = named;
  return named.size === 1 ? (only ?? null) : null;
}

/**
 * Everything that moved for the wallet, the fee it paid put back into SOL
 * so the legs show only what was moved, and the fee apart.
 */
function outside(tx: HistoryTransaction, changes: readonly Change[], wallet: string): Classified {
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
  if (touchesOtherTokens(tx, wallet)) return { kind: 'other_token' };
  // Nothing arrived: a transfer of nothing. Named by a beta token account it touched, else SOL.
  const token = changes.find((change) => change.token !== 'SOL' && change.touched)?.token ?? 'SOL';
  return {
    kind: 'receive',
    legs: [{ direction: 'in', token, amount: 0n }],
    counterparty: null,
    fee: null,
  };
}

/**
 * Reads one finalized transaction for `wallet`. Amounts come from the
 * balances before and after, never from instruction data, so a transfer
 * made through another program counts the same. `mints` is the registry's.
 * A transaction the ledger has never gets here (chain-reads.ts).
 */
export function classifyTransaction(
  tx: HistoryTransaction,
  wallet: string,
  mints: Readonly<Record<TokenSymbol, string>>,
): Classified {
  if (tx.failed) return { kind: 'failed' };
  const changes = TOKEN_SYMBOLS.map((token) => ({
    token,
    ...deltasFor(tx, token, wallet, mints[token]),
  }));
  const signed = tx.accounts.slice(0, tx.signerCount).includes(wallet);
  // The wallet's balance can fall without its signature: a delegate it approved can move it.
  if (signed || changes.some((change) => change.wallet < 0n)) return outside(tx, changes, wallet);
  return received(changes, tx, wallet);
}
