import 'server-only';
import type { OwnAllowance } from '@/features/allowance/server/own-allowances';
import { DEVICE_FLOAT_LAMPORTS } from '@/features/allowance/sizing';
import type { HistoryTransaction } from '@/features/chain/server/server-history';
import { largestOf } from './balance-changes';
import type { OwnAccounts } from './own-accounts';
import {
  changesFor,
  classifyTransaction,
  outside,
  sameFor,
  type Change,
  type ChainLeg,
  type Classified,
  type Listed,
  type Mints,
} from './receives';

/**
 * What a chain transaction is to a user who may have an AI allowance: the
 * main wallet's view (receives.ts), and on top of it
 * - between_wallets: money that moved between the user's main wallet and
 *   their allowance and went to nobody else. Setting the allowance up,
 *   stopping it and bringing its money home are this. Never a sale, and
 *   never "left your wallet";
 * - allowance_send, allowance_swap: what the AI spent from the allowance,
 *   which the main wallet neither signed nor was named in;
 * - nothing: neither the main wallet's money nor the allowance's moved, as
 *   when a stranger names the allowance in a transaction of their own.
 *
 * Every rule reads balances before and after, so a name in a transaction
 * proves nothing: `between_wallets` needs all of it to have stayed with the
 * user, and anything that didn't is listed as gone.
 */
export type OwnMove =
  | Classified
  | (Omit<Listed, 'kind'> & {
      readonly kind: 'between_wallets' | 'allowance_send' | 'allowance_swap';
    })
  | { readonly kind: 'nothing' };

/** Whether the transaction names any of the allowance's accounts. */
function names(tx: HistoryTransaction, allowance: OwnAllowance): boolean {
  const accounts = [allowance.config, allowance.wallet, ...allowance.tokenAccounts];
  return accounts.some((account) => tx.accounts.includes(account));
}

/** Whether the main wallet is in the transaction at all, itself or as a token account's owner. */
function namesMain(tx: HistoryTransaction, own: OwnAccounts): boolean {
  if (tx.accounts.includes(own.wallet)) return true;
  return [...tx.preTokenBalances, ...tx.postTokenBalances].some(
    (balance) => balance.owner === own.wallet,
  );
}

/** The accounts whose lamports rose, and by how much. */
function lamportsGained(tx: HistoryTransaction): readonly (readonly [string, bigint])[] {
  return tx.accounts.flatMap((account, index) => {
    const change = (tx.postBalances[index] ?? 0n) - (tx.preBalances[index] ?? 0n);
    return change > 0n ? [[account, change] as const] : [];
  });
}

/** Whether anyone else ended up with more of any token, a beta one or not. An unnamed owner is someone else. */
function tokensToOthers(tx: HistoryTransaction, own: OwnAccounts): boolean {
  const changes = new Map<string, bigint>();
  const add = (balances: HistoryTransaction['preTokenBalances'], sign: bigint) => {
    for (const { owner, mint, amount } of balances) {
      if (owner !== null && own.addresses.has(owner)) continue;
      const key = `${owner ?? 'unnamed'}|${mint}`;
      changes.set(key, (changes.get(key) ?? 0n) + sign * amount);
    }
  };
  add(tx.preTokenBalances, -1n);
  add(tx.postTokenBalances, 1n);
  return [...changes.values()].some((change) => change > 0n);
}

/**
 * Whether everything that moved stayed with the user. Opening an allowance
 * also leaves a little SOL with the AI's own key for its fees, which Stop
 * sends home. The server can't tell that key from a stranger, so exactly
 * that much may go to someone else, in a transaction that also pays for the
 * allowance's own account, and never a token.
 */
function stayedWithUser(
  tx: HistoryTransaction,
  named: readonly OwnAllowance[],
  own: OwnAccounts,
): boolean {
  const gained = lamportsGained(tx);
  const opening = named.some(({ config }) => gained.some(([account]) => account === config));
  const toOthers = gained.reduce(
    (sum, [account, change]) => (own.addresses.has(account) ? sum : sum + change),
    0n,
  );
  return toOthers <= (opening ? DEVICE_FLOAT_LAMPORTS : 0n) && !tokensToOthers(tx, own);
}

function legsOf(changes: readonly Change[], direction: ChainLeg['direction']): ChainLeg[] {
  return changes.flatMap(({ token, wallet }) => {
    if (direction === 'out' ? wallet >= 0n : wallet <= 0n) return [];
    return [{ direction, token, amount: wallet < 0n ? -wallet : wallet }];
  });
}

/** What the AI's key did with the allowance's money, or null when none of it left the allowance. */
function spentByAi(
  tx: HistoryTransaction,
  named: readonly OwnAllowance[],
  own: OwnAccounts,
  mints: Mints,
): OwnMove | null {
  const ours = new Set<string>(named.map((allowance) => allowance.wallet));
  const changes = changesFor(tx, { ours, alsoOwn: own.addresses }, mints);
  const out = legsOf(changes, 'out');
  if (out.length === 0) return null;
  const back = legsOf(changes, 'in');
  // The network fee came out of the AI's own fee money, not from the wallet or the allowance.
  if (back.length > 0) {
    return { kind: 'allowance_swap', legs: [...out, ...back], counterparty: null, fee: null };
  }
  const left = changes.filter((change) => change.wallet < 0n);
  const counterparty = sameFor(left, (change) => largestOf(change.rose));
  return { kind: 'allowance_send', legs: out, counterparty, fee: null };
}

/**
 * The main wallet signed, or its balance fell, in a transaction that names
 * an allowance. When some of it went to anyone else, the user's accounts are
 * read as one, so the entry says what really left them and who got it.
 */
function signedByUser(
  tx: HistoryTransaction,
  plain: Listed,
  named: readonly OwnAllowance[],
  own: OwnAccounts,
  mints: Mints,
): OwnMove {
  if (stayedWithUser(tx, named, own)) {
    return { ...plain, kind: 'between_wallets', counterparty: null };
  }
  const ours = new Set<string>([own.wallet, ...named.map((allowance) => allowance.wallet)]);
  return outside(tx, changesFor(tx, { ours, alsoOwn: own.addresses }, mints), own.wallet);
}

/** Reads one finalized transaction for the user who owns these accounts. */
export function classifyForUser(tx: HistoryTransaction, own: OwnAccounts, mints: Mints): OwnMove {
  const plain = classifyTransaction(tx, own.wallet, mints, own.addresses);
  const named = own.allowances.filter((allowance) => names(tx, allowance));
  if (plain.kind === 'failed' || named.length === 0) return plain;
  if (plain.kind === 'outside') return signedByUser(tx, plain, named, own, mints);
  const spent = spentByAi(tx, named, own, mints);
  if (spent !== null) {
    const cameHome = plain.kind === 'receive' && plain.legs.some((leg) => leg.amount > 0n);
    if (!cameHome || !stayedWithUser(tx, named, own)) return spent;
    return { ...plain, kind: 'between_wallets', counterparty: null };
  }
  return namesMain(tx, own) ? plain : { kind: 'nothing' };
}
