import type { Address } from '@solana/kit';
import type { ComputeBudget } from '@voxsol/solana/check';
import type { DecodedTransaction } from '@voxsol/solana/decode';
import {
  observeChange,
  observedAddresses,
  type AccountsSnapshot,
  type ObservationRpc,
  type ObservedChange,
  type RawAccount,
  type RefusalReason,
  type SimulationAnswer,
} from '@voxsol/solana/observe';

/** What one setup transaction asks the browser's RPC to simulate. */
export interface SetupSimulateRequest {
  readonly transaction: DecodedTransaction;
  readonly computeBudget: ComputeBudget;
  readonly wallet: Address;
  readonly userTokenAccounts: readonly Address[];
  readonly config: Address;
}

export type SetupRefusal = RefusalReason | 'config_missing' | 'simulation_unavailable';

/** A simulation the judge can read. The config may be absent before the first step. */
export interface SetupPassed {
  readonly observed: ObservedChange;
  readonly configBefore: Uint8Array | null;
  readonly configAfter: Uint8Array;
  readonly before: ReadonlyMap<Address, RawAccount | null>;
  readonly after: ReadonlyMap<Address, RawAccount | null>;
  readonly slot: bigint;
}

export type SetupSimulated =
  | { readonly ok: true; readonly value: SetupPassed }
  | { readonly ok: false; readonly reason: SetupRefusal };

/** The config, the wallet and every writable, once each. A node will not return an account the transaction does not name. */
export function setupAddresses(request: SetupSimulateRequest): Address[] {
  return [...new Set([request.config, ...observedAddresses(request.transaction, request.wallet)])];
}

function copyAccount(account: RawAccount | null): RawAccount | null {
  if (account === null) return null;
  return { ...account, data: Uint8Array.from(account.data) };
}

function dataAt(
  addresses: readonly Address[],
  accounts: readonly (RawAccount | null)[],
  config: Address,
): Uint8Array | null {
  const index = addresses.indexOf(config);
  const account = index < 0 ? null : (accounts[index] ?? null);
  return account === null ? null : Uint8Array.from(account.data);
}

function accountMap(
  addresses: readonly Address[],
  accounts: readonly (RawAccount | null)[],
): Map<Address, RawAccount | null> {
  return new Map(
    addresses.map((address, index) => [address, copyAccount(accounts[index] ?? null)]),
  );
}

/**
 * The first setup transaction creates the config, so a missing before-account
 * means it did not exist. Faking a system account there would look like an
 * owner change. A missing after-account means it was not created.
 */
export function assembleSetup(input: {
  readonly request: SetupSimulateRequest;
  readonly addresses: readonly Address[];
  readonly before: readonly (RawAccount | null)[];
  readonly simulation: SimulationAnswer;
  readonly slot: bigint;
}): SetupSimulated {
  const observed = observeChange({
    transaction: input.request.transaction,
    computeBudget: input.request.computeBudget,
    wallet: input.request.wallet,
    userTokenAccounts: input.request.userTokenAccounts,
    addresses: input.addresses,
    before: input.before,
    simulation: input.simulation,
  });
  if (!observed.ok) return { ok: false, reason: observed.reason };
  const after = input.simulation.accounts;
  const configAfter = after === null ? null : dataAt(input.addresses, after, input.request.config);
  if (configAfter === null || after === null) return { ok: false, reason: 'config_missing' };
  return {
    ok: true,
    value: {
      observed: observed.value,
      configBefore: dataAt(input.addresses, input.before, input.request.config),
      configAfter,
      before: accountMap(input.addresses, input.before),
      after: accountMap(input.addresses, after),
      slot: input.slot,
    },
  };
}

/** Reads the accounts, then simulates those exact bytes at that read's slot. A throw stays here. */
export async function runSetupSimulation(
  rpc: ObservationRpc,
  request: SetupSimulateRequest,
  snapshot?: AccountsSnapshot,
): Promise<SetupSimulated> {
  const addresses = setupAddresses(request);
  try {
    const read = snapshot ?? (await rpc.getAccounts(addresses));
    if (read.accounts.length !== addresses.length) {
      return { ok: false, reason: 'simulation_unavailable' };
    }
    const simulation = await rpc.simulate(request.transaction.wire, addresses, read.slot);
    return assembleSetup({
      request,
      addresses,
      before: read.accounts,
      simulation,
      slot: read.slot,
    });
  } catch {
    return { ok: false, reason: 'simulation_unavailable' };
  }
}
