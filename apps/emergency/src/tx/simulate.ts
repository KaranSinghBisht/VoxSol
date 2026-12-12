import type { Address } from '@solana/kit';
import type { ComputeBudget } from '@voxsol/solana/check';
import type { DecodedTransaction } from '@voxsol/solana/decode';
import {
  observeChange,
  observedAddresses,
  type ObservationRpc,
  type ObservedChange,
  type RawAccount,
  type SimulationAnswer,
} from '@voxsol/solana/observe';
import { fail, pass, type Check } from '../codes';

export interface SimulateExactRequest {
  readonly transaction: DecodedTransaction;
  readonly computeBudget: ComputeBudget;
  readonly wallet: Address;
  readonly userTokenAccounts: readonly Address[];
  readonly config: Address;
}

export interface Simulated {
  readonly observed: ObservedChange;
  readonly configBefore: Uint8Array;
  readonly configAfter: Uint8Array;
  readonly before: ReadonlyMap<Address, RawAccount | null>;
}

/** The config, the wallet and every writable account, once each. */
export function exactAddresses(request: SimulateExactRequest): Address[] {
  const base = observedAddresses(request.transaction, request.wallet);
  return [...new Set([request.config, ...base])];
}

function copyAccount(account: RawAccount | null): RawAccount | null {
  if (account === null) return null;
  return { ...account, data: Uint8Array.from(account.data) };
}

function accountData(account: RawAccount | null): Uint8Array | null {
  if (account === null) return null;
  return Uint8Array.from(account.data);
}

function configBytes(
  addresses: readonly Address[],
  accounts: readonly (RawAccount | null)[],
  config: Address,
): Uint8Array | null {
  const index = addresses.indexOf(config);
  if (index < 0) return null;
  return accountData(accounts[index] ?? null);
}

export function assembleExact(input: {
  readonly request: SimulateExactRequest;
  readonly addresses: readonly Address[];
  readonly before: readonly (RawAccount | null)[];
  readonly simulation: SimulationAnswer;
}): Check<Simulated> {
  const { request, addresses, before, simulation } = input;
  const observed = observeChange({
    transaction: request.transaction,
    computeBudget: request.computeBudget,
    wallet: request.wallet,
    userTokenAccounts: request.userTokenAccounts,
    addresses,
    before,
    simulation,
  });
  if (!observed.ok) return fail(observed.reason);
  const configBefore = configBytes(addresses, before, request.config);
  const after = simulation.accounts;
  const configAfter = after === null ? null : configBytes(addresses, after, request.config);
  if (configBefore === null || configAfter === null) return fail('config_missing');
  const snapshot = new Map(
    addresses.map((address, index) => [address, copyAccount(before[index] ?? null)]),
  );
  return pass({ observed: observed.value, configBefore, configAfter, before: snapshot });
}

/**
 * Reads the accounts, then simulates the exact unsigned bytes at that slot.
 * A throw from the node becomes simulation_unavailable. Its text is dropped.
 */
export async function runSimulateExact(
  rpc: ObservationRpc,
  request: SimulateExactRequest,
): Promise<Check<Simulated>> {
  const addresses = exactAddresses(request);
  try {
    const snapshot = await rpc.getAccounts(addresses);
    if (snapshot.accounts.length !== addresses.length) return fail('simulation_unavailable');
    const simulation = await rpc.simulate(request.transaction.wire, addresses, snapshot.slot);
    return assembleExact({ request, addresses, before: snapshot.accounts, simulation });
  } catch {
    return fail('simulation_unavailable');
  }
}
