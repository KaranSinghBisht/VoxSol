// Copies of an observation with one field changed. The program will not
// produce these; the tests that use them say so.

import type { Address } from '@solana/kit';
import type { AccountState, ObservedChange, TokenAccountState } from '@voxsol/solana/observe';

import { SYSTEM_PROGRAM_ADDRESS } from '../../src/program';

type ObservedAccount = ObservedChange['accounts'][number];

export function mapAccount(
  observed: ObservedChange,
  at: Address,
  change: (account: ObservedAccount) => ObservedAccount,
): ObservedChange {
  return {
    ...observed,
    accounts: observed.accounts.map((account) =>
      account.address === at ? change(account) : account,
    ),
  };
}

export function requireAccount(observed: ObservedChange, at: Address): ObservedAccount {
  const found = observed.accounts.find((account) => account.address === at);
  if (found === undefined) throw new Error(`Not observed: ${at}`);
  return found;
}

export function mapAfter(
  observed: ObservedChange,
  at: Address,
  change: (after: AccountState) => AccountState,
): ObservedChange {
  return mapAccount(observed, at, (account) => {
    if (account.after === null) throw new Error(`No after state: ${at}`);
    return { ...account, after: change(account.after) };
  });
}

export function systemState(amount: bigint, programOwner = SYSTEM_PROGRAM_ADDRESS): AccountState {
  return { lamports: amount, programOwner, executable: false, dataLength: 0, token: null };
}

export function tokenOf(
  mint: Address,
  owner: Address,
  amount: bigint,
  extra: Partial<TokenAccountState> = {},
): TokenAccountState {
  return {
    mint,
    owner,
    amount,
    delegate: null,
    delegatedAmount: 0n,
    isNative: false,
    closeAuthority: null,
    extensions: new Uint8Array(),
    ...extra,
  };
}

export function appendAccount(
  observed: ObservedChange,
  at: Address,
  before: AccountState | null,
  after: AccountState | null,
): ObservedChange {
  const account: ObservedAccount = { address: at, before, after, userControlled: false };
  return { ...observed, accounts: [...observed.accounts, account] };
}

/** The observed wallet pair follows the main account after a lamport edit. */
export function followWallet(observed: ObservedChange, main: Address): ObservedChange {
  const account = requireAccount(observed, main);
  if (account.before === null || account.after === null)
    throw new Error(`Main sides missing: ${main}`);
  return {
    ...observed,
    wallet: {
      lamportsBefore: account.before.lamports,
      lamportsAfter: account.after.lamports,
    },
  };
}

export function lamportsAfter(observed: ObservedChange, at: Address, by: bigint): ObservedChange {
  return mapAfter(observed, at, (after) => ({ ...after, lamports: after.lamports + by }));
}

/** Both sides gain a token account that differs only in its amount. */
export function tokenDelta(
  observed: ObservedChange,
  at: Address,
  mint: Address,
  owner: Address,
  beforeAmount: bigint,
  afterAmount: bigint,
): ObservedChange {
  return mapAccount(observed, at, (account) => {
    if (account.before === null || account.after === null) throw new Error(`Missing side: ${at}`);
    return {
      ...account,
      before: { ...account.before, token: tokenOf(mint, owner, beforeAmount) },
      after: { ...account.after, token: tokenOf(mint, owner, afterAmount) },
    };
  });
}

export function mapBefore(
  observed: ObservedChange,
  at: Address,
  change: (before: AccountState) => AccountState,
): ObservedChange {
  return mapAccount(observed, at, (account) => {
    if (account.before === null) throw new Error(`No before state: ${at}`);
    return { ...account, before: change(account.before) };
  });
}

export function mapToken(
  observed: ObservedChange,
  at: Address,
  side: 'before' | 'after',
  change: (token: TokenAccountState) => TokenAccountState,
): ObservedChange {
  const apply = (state: AccountState): AccountState => {
    if (state.token === null) throw new Error(`No token at ${at}`);
    return { ...state, token: change(state.token) };
  };
  return side === 'after' ? mapAfter(observed, at, apply) : mapBefore(observed, at, apply);
}
