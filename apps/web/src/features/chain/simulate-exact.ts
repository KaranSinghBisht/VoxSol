import type { Address } from '@solana/kit';
import type { ComputeBudget } from '@voxsol/solana/check';
import type { DecodedTransaction } from '@voxsol/solana/decode';
import {
  observeChange,
  observedAddresses,
  type ObservationRpc,
  type ObservedChange,
  type RawAccount,
  type RefusalReason,
  type SimulationAnswer,
} from '@voxsol/solana/observe';

/**
 * What the gate asks the browser's own RPC to simulate: the exact unsigned
 * transaction, the session wallet, that wallet's own token accounts, and the
 * Swig config whose bytes the root check compares.
 */
export interface SimulateExactRequest {
  readonly transaction: DecodedTransaction;
  readonly computeBudget: ComputeBudget;
  readonly wallet: Address;
  readonly userTokenAccounts: readonly Address[];
  readonly config: Address;
}

export type ExactRefusal = RefusalReason | 'config_missing' | 'simulation_unavailable';

export type ExactResult =
  | {
      readonly ok: true;
      readonly observed: ObservedChange;
      readonly configBefore: Uint8Array;
      readonly configAfter: Uint8Array;
      readonly before: ReadonlyMap<Address, RawAccount | null>;
    }
  | { readonly ok: false; readonly reason: ExactRefusal };

/**
 * The config, the wallet and every writable account, once each. All are in
 * the transaction: a node refuses to return more accounts than it names,
 * and one it doesn't name can't change.
 */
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

/**
 * Copies the config bytes out of the snapshot. Callers keep their own
 * buffers; a later mutation must not change what was judged.
 */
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
}): ExactResult {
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
  if (!observed.ok) return { ok: false, reason: observed.reason };
  const configBefore = configBytes(addresses, before, request.config);
  const after = simulation.accounts;
  const configAfter = after === null ? null : configBytes(addresses, after, request.config);
  if (configBefore === null || configAfter === null) return { ok: false, reason: 'config_missing' };
  const snapshot = new Map(
    addresses.map((address, index) => [address, copyAccount(before[index] ?? null)]),
  );
  return { ok: true, observed: observed.value, configBefore, configAfter, before: snapshot };
}

/**
 * Reads the accounts, then simulates the exact bytes at that read's slot.
 * An outage or a malformed answer throws inside the RPC adapter. The throw
 * becomes `simulation_unavailable`: the RPC's text never leaves this function.
 */
export async function runSimulateExact(
  rpc: ObservationRpc,
  request: SimulateExactRequest,
): Promise<ExactResult> {
  const addresses = exactAddresses(request);
  try {
    const snapshot = await rpc.getAccounts(addresses);
    if (snapshot.accounts.length !== addresses.length) {
      return { ok: false, reason: 'simulation_unavailable' };
    }
    const simulation = await rpc.simulate(request.transaction.wire, addresses, snapshot.slot);
    return assembleExact({ request, addresses, before: snapshot.accounts, simulation });
  } catch {
    return { ok: false, reason: 'simulation_unavailable' };
  }
}
