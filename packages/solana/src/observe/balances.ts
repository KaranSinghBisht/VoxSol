import type { Address } from '@solana/kit';
import { TOKENS } from '@voxsol/intents/tokens';
import { isUnopened, type AccountState } from './accounts';
import type { Deposits, Movement, ObservedAccount, OpenedAccount } from './types';

/** SOL, native or wrapped, moves under the wrapped SOL mint. */
const SOL_MINT = TOKENS.SOL.mint as Address;

/**
 * Lamports an account holds beyond what it holds as SOL: a token account's
 * rent deposit. A wrapped SOL account's token amount is SOL, not deposit.
 */
function depositOf(state: AccountState | null): bigint {
  if (state === null) return 0n;
  const token = state.token;
  return state.lamports - (token?.isNative ? token.amount : 0n);
}

function add(deltas: Map<Address, bigint>, mint: Address, amount: bigint): void {
  deltas.set(mint, (deltas.get(mint) ?? 0n) + amount);
}

function tokenDeltas(accounts: readonly ObservedAccount[]): Map<Address, bigint> {
  const deltas = new Map<Address, bigint>([[SOL_MINT, 0n]]);
  for (const { before, after } of accounts) {
    if (before?.token) add(deltas, before.token.mint, -before.token.amount);
    if (after?.token) add(deltas, after.token.mint, after.token.amount);
  }
  return deltas;
}

function depositChanges(tokenAccounts: readonly ObservedAccount[]): bigint[] {
  return tokenAccounts.map(({ before, after }) => depositOf(after) - depositOf(before));
}

const sum = (values: readonly bigint[]): bigint => values.reduce((total, each) => total + each, 0n);

/** The lamports the wallet itself holds, 0 when it doesn't exist. */
export function lamportsOf(state: AccountState | null): bigint {
  return state?.lamports ?? 0n;
}

export interface BalanceInput {
  readonly wallet: ObservedAccount;
  /** The user's token accounts, never the wallet. */
  readonly tokenAccounts: readonly ObservedAccount[];
  readonly others: readonly ObservedAccount[];
  readonly feePaidByUser: bigint;
}

/**
 * Per mint, what leaves and what arrives for the user. Token amounts are
 * summed over every token account the user controls. SOL nets the wallet's
 * lamports, wrapped SOL amounts and the user's deposit changes, then adds the
 * fee back, so it counts only SOL that left for, or came from, someone else.
 */
export function movementsOf(input: BalanceInput): Movement[] {
  const deltas = tokenDeltas(input.tokenAccounts);
  const walletDelta = lamportsOf(input.wallet.after) - lamportsOf(input.wallet.before);
  const deposits = sum(depositChanges(input.tokenAccounts));
  add(deltas, SOL_MINT, walletDelta + input.feePaidByUser + deposits);
  return [...deltas]
    .filter(([, delta]) => delta !== 0n)
    .map(([mint, delta]) => ({
      mint,
      leaves: delta < 0n ? -delta : 0n,
      arrives: delta > 0n ? delta : 0n,
    }));
}

/** The part of `held` this transaction put there: lamports sent to the address beforehand aren't its doing. */
function added(held: bigint, before: AccountState | null): bigint {
  const difference = held - lamportsOf(before);
  return difference > 0n ? difference : 0n;
}

function openedForOthers(others: readonly ObservedAccount[]): OpenedAccount[] {
  return others.flatMap(({ address, before, after }) => {
    if (!isUnopened(before) || !after?.token) return [];
    const { owner, mint } = after.token;
    return [{ address, owner, mint, lamports: added(after.lamports, before) }];
  });
}

/** The user's token accounts not open before, and the deposit that opened each. */
function openedOwnAccounts(tokenAccounts: readonly ObservedAccount[]): OpenedAccount[] {
  return tokenAccounts.flatMap(({ address, before, after }) => {
    if (!isUnopened(before) || !after?.token) return [];
    const { owner, mint } = after.token;
    return [{ address, owner, mint, lamports: added(depositOf(after), before) }];
  });
}

/** Deposits into and out of the user's token accounts, and the accounts opened. */
export function depositsOf(input: BalanceInput): Deposits {
  const changes = depositChanges(input.tokenAccounts);
  return {
    intoOwnAccounts: sum(changes.filter((change) => change > 0n)),
    refundedFromOwnAccounts: -sum(changes.filter((change) => change < 0n)),
    openedForOthers: openedForOthers(input.others),
    openedOwnAccounts: openedOwnAccounts(input.tokenAccounts),
  };
}
