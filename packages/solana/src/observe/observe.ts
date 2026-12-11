import type { Address } from '@solana/kit';
import type { ComputeBudget } from '../check/compute-budget';
import type { DecodedTransaction } from '../decode/types';
import { passes, refuse, type Checked } from '../refusal';
import { accountState, isUnopened, type RawAccount } from './accounts';
import { authorityChangesOf, closedAccountsOf } from './authority';
import { depositsOf, lamportsOf, movementsOf, type BalanceInput } from './balances';
import { checkConsistency, type PreState } from './consistency';
import type { ObservedAccount, ObservedChange, ObservedFee, SimulationAnswer } from './types';

/** The base fee: 5,000 lamports for each required signature. */
export const LAMPORTS_PER_SIGNATURE = 5_000n;

export interface ObservationInput {
  readonly transaction: DecodedTransaction;
  readonly computeBudget: ComputeBudget;
  /** The user's wallet. */
  readonly wallet: Address;
  /** The user's token accounts for the tokens involved, derived by the caller. */
  readonly userTokenAccounts: readonly Address[];
  /** The addresses read before and asked of the simulation, in the same order. */
  readonly addresses: readonly Address[];
  readonly before: readonly (RawAccount | null)[];
  readonly simulation: SimulationAnswer;
}

function feeOf(input: ObservationInput): ObservedFee {
  const { transaction, computeBudget, wallet } = input;
  return {
    payer: transaction.feePayer,
    paidByUser: transaction.feePayer === wallet,
    base: LAMPORTS_PER_SIGNATURE * BigInt(transaction.signers.length),
    priority: computeBudget.priorityFee,
  };
}

function isUsers(input: ObservationInput, account: ObservedAccount): boolean {
  const { wallet, userTokenAccounts } = input;
  if (account.address === wallet || userTokenAccounts.includes(account.address)) return true;
  return account.before?.token?.owner === wallet || account.after?.token?.owner === wallet;
}

function observedAccounts(
  input: ObservationInput,
  after: readonly (RawAccount | null)[],
): ObservedAccount[] {
  return input.addresses.map((address, index) => {
    const account = {
      address,
      before: accountState(input.before[index] ?? null),
      after: accountState(after[index] ?? null),
      userControlled: false,
    };
    return { ...account, userControlled: isUsers(input, account) };
  });
}

function split(input: ObservationInput, accounts: readonly ObservedAccount[], fee: ObservedFee) {
  const wallet = accounts.find((account) => account.address === input.wallet) ?? {
    address: input.wallet,
    before: null,
    after: null,
    userControlled: true,
  };
  const balances: BalanceInput = {
    wallet,
    tokenAccounts: accounts.filter((each) => each.userControlled && each !== wallet),
    others: accounts.filter((each) => !each.userControlled),
    feePaidByUser: fee.paidByUser ? fee.base + fee.priority : 0n,
  };
  return balances;
}

/**
 * The check's own reads of the accounts its answer rests on: the user's,
 * and any account the transaction opens. The simulation has to start from
 * these. Nothing is worked out from a pool's balances, and those of a busy
 * one move between the read and the simulation.
 */
function restsOn(input: ObservationInput, accounts: readonly ObservedAccount[]): PreState {
  const pre = new Map<Address, RawAccount | null>();
  accounts.forEach(({ address, before, after, userControlled }, index) => {
    const opened = isUnopened(before) && after?.token;
    if (userControlled || opened) pre.set(address, input.before[index] ?? null);
  });
  return pre;
}

/**
 * The observation must cover the wallet and every account the transaction
 * can write, once each: an account left out could change unseen.
 */
function coversTransaction(input: ObservationInput): boolean {
  const { addresses, transaction, wallet } = input;
  const observed = new Set(addresses);
  if (observed.size !== addresses.length || !observed.has(wallet)) return false;
  return transaction.accounts.every(
    (account) => !account.writable || observed.has(account.address),
  );
}

/**
 * Turns what the check read before and what the simulation returned into
 * what changes for the user. Pure: no RPC, no clock. An observation that
 * leaves out the wallet or a writable account is `observation_incomplete`; a
 * simulation that failed is `simulation_failed`; one whose answer is
 * incomplete is `simulation_unavailable`; extras that disagree with the
 * check's own reads are `lookup_table_mismatch`, `state_changed` or
 * `fee_mismatch`.
 */
export function observeChange(input: ObservationInput): Checked<ObservedChange> {
  const { simulation, addresses, before } = input;
  if (!coversTransaction(input)) return refuse('observation_incomplete');
  if (simulation.failed) return refuse('simulation_failed');
  const after = simulation.accounts;
  if (after === null || after.length !== addresses.length || before.length !== addresses.length) {
    return refuse('simulation_unavailable');
  }
  const fee = feeOf(input);
  const accounts = observedAccounts(input, after);
  const pre = restsOn(input, accounts);
  const consistent = checkConsistency(input.transaction, simulation, pre, fee.base + fee.priority);
  if (!consistent.ok) return consistent;
  const balances = split(input, accounts, fee);
  return passes({
    movements: movementsOf(balances),
    fee,
    deposits: depositsOf(balances),
    authorityChanges: authorityChangesOf(input.wallet, balances.wallet, balances.tokenAccounts),
    closedAccounts: closedAccountsOf(balances.wallet, balances.tokenAccounts),
    wallet: {
      lamportsBefore: lamportsOf(balances.wallet.before),
      lamportsAfter: lamportsOf(balances.wallet.after),
    },
    accounts,
  });
}
