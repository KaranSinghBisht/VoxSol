import { AccountRole, type Address, type Instruction } from '@solana/kit';
import type { ComputeBudget } from '../../src/check/index';
import { decodeTransaction, type DecodedTransaction } from '../../src/decode/index';
import {
  observeChange,
  observedAddresses,
  type ObservationRpc,
  type RawAccount,
  type SimulationAnswer,
} from '../../src/observe/index';
import { SYSTEM_PROGRAM } from '../../src/programs';
import { NO_TABLES, wireOf } from './transactions';

/** One account's state before and after, as a simulation would report it. */
export interface AccountChange {
  readonly address: Address;
  readonly before: RawAccount | null;
  readonly after: RawAccount | null;
}

export interface Scenario {
  readonly wallet: Address;
  readonly changes: readonly AccountChange[];
  readonly feePayer?: Address;
  readonly userTokenAccounts?: readonly Address[];
  readonly computeBudget?: ComputeBudget;
  readonly simulation?: Partial<SimulationAnswer>;
}

export const NO_BUDGET: ComputeBudget = { unitLimit: null, unitPrice: 0n, priorityFee: 0n };

/** A transaction that names every changed account as writable, and the wallet as a signer. */
export async function transactionFor(scenario: Scenario): Promise<DecodedTransaction> {
  const touched: Instruction = {
    programAddress: SYSTEM_PROGRAM,
    accounts: [
      { address: scenario.wallet, role: AccountRole.WRITABLE_SIGNER },
      ...scenario.changes
        .filter((change) => change.address !== scenario.wallet)
        .map((change) => ({ address: change.address, role: AccountRole.WRITABLE })),
    ],
    data: Uint8Array.from([2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  };
  const decoded = await decodeTransaction(
    wireOf(scenario.feePayer ?? scenario.wallet, [touched]),
    NO_TABLES,
  );
  if (!decoded.ok) throw new Error(decoded.reason);
  return decoded.value;
}

/**
 * An RPC that answers from a script: each address's state before, and after
 * the simulation. Addresses the script doesn't name don't exist.
 */
export function scriptedRpc(
  changes: readonly AccountChange[],
  extras: Partial<SimulationAnswer> = {},
): ObservationRpc {
  const stateOf = (address: Address, side: 'before' | 'after') =>
    changes.find((change) => change.address === address)?.[side] ?? null;
  return {
    getAccounts: (addresses) =>
      Promise.resolve({ slot: 1n, accounts: addresses.map((each) => stateOf(each, 'before')) }),
    simulate: (_wire, addresses) =>
      Promise.resolve({
        failed: false,
        accounts: addresses.map((each) => stateOf(each, 'after')),
        fee: null,
        preBalances: null,
        preTokenBalances: null,
        loadedAddresses: null,
        ...extras,
      }),
  };
}

/** Runs observeChange on a scenario, with no RPC: before and after are given. */
export async function observeScenario(scenario: Scenario) {
  const transaction = await transactionFor(scenario);
  const addresses = observedAddresses(transaction, scenario.wallet);
  const stateOf = (address: Address, side: 'before' | 'after') =>
    scenario.changes.find((change) => change.address === address)?.[side] ?? null;
  const simulation: SimulationAnswer = {
    failed: false,
    accounts: addresses.map((address) => stateOf(address, 'after')),
    fee: null,
    preBalances: null,
    preTokenBalances: null,
    loadedAddresses: null,
    ...scenario.simulation,
  };
  return observeChange({
    transaction,
    computeBudget: scenario.computeBudget ?? NO_BUDGET,
    wallet: scenario.wallet,
    userTokenAccounts: scenario.userTokenAccounts ?? [],
    addresses,
    before: addresses.map((address) => stateOf(address, 'before')),
    simulation,
  });
}
