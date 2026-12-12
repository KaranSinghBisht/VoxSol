import type { Address } from '@solana/kit';
import type { ComputeBudget } from '@voxsol/solana/check';
import type { DecodedTransaction } from '@voxsol/solana/decode';
import {
  observeChange,
  observedAddresses,
  type ObservedChange,
  type RawAccount,
  type SimulationAnswer,
} from '@voxsol/solana/observe';
import type { SpendChain } from './spend-types';

export interface WatchedSpend {
  readonly observed: ObservedChange;
  readonly slot: bigint;
  readonly after: ReadonlyMap<Address, RawAccount | null>;
}

export type WatchResult =
  | { readonly ok: true; readonly value: WatchedSpend }
  | { readonly ok: false; readonly reason: string };

function copyAccount(account: RawAccount | null): RawAccount | null {
  if (account === null) return null;
  return { ...account, data: Uint8Array.from(account.data) };
}

/**
 * Accounts the transaction does not name cannot change. They are read once
 * and appended with the same bytes before and after, so a node is never
 * asked for an account the transaction does not list.
 */
async function appendQuiet(
  chain: SpendChain,
  addresses: Address[],
  before: (RawAccount | null)[],
  after: (RawAccount | null)[],
  extra: readonly Address[],
): Promise<boolean> {
  for (const token of extra) {
    if (addresses.includes(token)) continue;
    const snap = await chain.getAccounts([token]);
    if (snap === null || snap.accounts.length !== 1) return false;
    const account = copyAccount(snap.accounts[0] ?? null);
    addresses.push(token);
    before.push(account);
    after.push(copyAccount(account));
  }
  return true;
}

function simulationOf(
  after: readonly (RawAccount | null)[],
  answer: SimulationAnswer,
): SimulationAnswer {
  return {
    failed: false,
    accounts: after,
    fee: answer.fee,
    preBalances: answer.preBalances,
    preTokenBalances: answer.preTokenBalances,
    loadedAddresses: answer.loadedAddresses,
  };
}

/** Simulate, then observe the allowance wallet, its token accounts, and every writable. */
export async function watchSpend(input: {
  readonly chain: SpendChain;
  readonly transaction: DecodedTransaction;
  readonly wire: string;
  readonly wallet: Address;
  readonly userTokenAccounts: readonly Address[];
  readonly computeBudget: ComputeBudget;
}): Promise<WatchResult> {
  const addresses = observedAddresses(input.transaction, input.wallet);
  const snap = await input.chain.getAccounts(addresses);
  if (snap === null || snap.accounts.length !== addresses.length) {
    return { ok: false, reason: 'observation_incomplete' };
  }
  const simulated = await input.chain.simulate(input.wire, addresses, snap.slot);
  if (simulated === null || simulated.slot < snap.slot) {
    return { ok: false, reason: 'simulation_unavailable' };
  }
  if (simulated.answer.failed) return { ok: false, reason: 'simulation_failed' };
  const posted = simulated.answer.accounts;
  if (posted === null || posted.length !== addresses.length) {
    return { ok: false, reason: 'simulation_unavailable' };
  }
  const before = snap.accounts.map(copyAccount);
  const after = posted.map(copyAccount);
  const quiet = await appendQuiet(input.chain, addresses, before, after, input.userTokenAccounts);
  if (!quiet) return { ok: false, reason: 'observation_incomplete' };
  const observed = observeChange({
    transaction: input.transaction,
    computeBudget: input.computeBudget,
    wallet: input.wallet,
    userTokenAccounts: input.userTokenAccounts,
    addresses,
    before,
    simulation: simulationOf(after, simulated.answer),
  });
  if (!observed.ok) return { ok: false, reason: observed.reason };
  return {
    ok: true,
    value: {
      observed: observed.value,
      slot: simulated.slot,
      after: new Map(addresses.map((at, index) => [at, after[index] ?? null])),
    },
  };
}
