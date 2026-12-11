import type { Address } from '@solana/kit';
import type { AccountState, RawAccount } from './accounts';

/**
 * What a simulation reported, in the shape the check needs. `accounts` are the
 * post-states of the requested addresses, in request order. The other fields
 * are optional extras that newer RPC nodes return (Agave's simulate result
 * has `fee`, `preBalances`, `preTokenBalances` and `loadedAddresses`); when
 * present, the check uses them to catch a race or a lookup-table mismatch.
 */
export interface SimulationAnswer {
  /** The simulation reported an error. Its text is never kept. */
  readonly failed: boolean;
  readonly accounts: readonly (RawAccount | null)[] | null;
  readonly fee: bigint | null;
  /** Lamports of every transaction account before it ran, in message order. */
  readonly preBalances: readonly bigint[] | null;
  /** Token amounts of the transaction's token accounts before it ran. */
  readonly preTokenBalances:
    readonly { readonly accountIndex: number; readonly amount: bigint }[] | null;
  readonly loadedAddresses: {
    readonly writable: readonly Address[];
    readonly readonly: readonly Address[];
  } | null;
}

/**
 * How much of one token leaves and arrives, in base units. One of the two is
 * zero: changes are netted per mint. SOL, native and wrapped, is one movement
 * under the wrapped SOL mint, as `@voxsol/spoken-preview` expects.
 */
export interface Movement {
  readonly mint: Address;
  readonly leaves: bigint;
  readonly arrives: bigint;
}

/** The network fee the transaction pays, and whether the user's wallet pays it. */
export interface ObservedFee {
  readonly payer: Address;
  readonly paidByUser: boolean;
  /** 5,000 lamports per required signature. */
  readonly base: bigint;
  /** The compute unit price times the limit, rounded up. */
  readonly priority: bigint;
}

/**
 * A token account this transaction opens, and the lamports the transaction
 * put in it: less than it holds when someone had sent lamports there before.
 */
export interface OpenedAccount {
  readonly address: Address;
  readonly owner: Address;
  readonly mint: Address;
  readonly lamports: bigint;
}

/** Rent deposits: lamports that move into or out of accounts rather than to someone. */
export interface Deposits {
  /** Lamports newly held by the user's own token accounts (opening one). */
  readonly intoOwnAccounts: bigint;
  /** Lamports released from the user's token accounts (closing one). */
  readonly refundedFromOwnAccounts: bigint;
  /** Token accounts opened for others, such as a recipient's. */
  readonly openedForOthers: readonly OpenedAccount[];
  /** The user's own token accounts this transaction opens, with the deposit that opened each. */
  readonly openedOwnAccounts: readonly OpenedAccount[];
}

export const AUTHORITY_CHANGES = [
  /** The account now belongs to another program (System Assign of the wallet, for one). */
  'program_owner',
  /** A token account's owner changed. */
  'owner',
  /** A token account gained a delegate, or a larger delegated amount. */
  'delegate',
  /** A token account gained a close authority. */
  'close_authority',
  /** A Token-2022 account's extensions changed. */
  'extensions',
  /** The wallet gained data (System Allocate). */
  'wallet_data',
] as const;

export type AuthorityChangeKind = (typeof AUTHORITY_CHANGES)[number];

export interface AuthorityChange {
  readonly address: Address;
  readonly change: AuthorityChangeKind;
}

/** An account of the user's that existed before and is gone after. `mint` is null for the wallet. */
export interface ClosedAccount {
  readonly address: Address;
  readonly mint: Address | null;
}

/** One observed account, before and after, and whether the user controls it. */
export interface ObservedAccount {
  readonly address: Address;
  readonly before: AccountState | null;
  readonly after: AccountState | null;
  readonly userControlled: boolean;
}

/**
 * What the transaction actually does to the user, from a simulation: the
 * user is the wallet and every token account it owns (or that is derived for
 * it), before or after.
 */
export interface ObservedChange {
  /** Per mint, only the mints that change, SOL first. Excludes the fee and rent deposits. */
  readonly movements: readonly Movement[];
  readonly fee: ObservedFee;
  readonly deposits: Deposits;
  readonly authorityChanges: readonly AuthorityChange[];
  readonly closedAccounts: readonly ClosedAccount[];
  /** The wallet's own lamports, for the SOL reserve. */
  readonly wallet: { readonly lamportsBefore: bigint; readonly lamportsAfter: bigint };
  readonly accounts: readonly ObservedAccount[];
}
