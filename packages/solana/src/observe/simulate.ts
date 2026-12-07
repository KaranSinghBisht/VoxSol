import type { Address } from '@solana/kit';
import type { ComputeBudget } from '../check/compute-budget';
import type { DecodedTransaction } from '../decode/types';
import { refuse, type Checked } from '../refusal';
import { observeChange } from './observe';
import type { AccountsSnapshot, ObservationRpc } from './rpc';
import type { ObservedChange, SimulationAnswer } from './types';

export interface ObserveRequest {
  readonly transaction: DecodedTransaction;
  readonly computeBudget: ComputeBudget;
  readonly wallet: Address;
  /** The user's token accounts, derived (userTokenAccountsOf), never from a server. */
  readonly userTokenAccounts: readonly Address[];
}

/**
 * What the check reads and asks the simulation for: the wallet, then every
 * account the transaction can write. Only those can change, and RPC nodes
 * accept at most as many addresses as the transaction has accounts.
 */
export function observedAddresses(transaction: DecodedTransaction, wallet: Address): Address[] {
  const writable = transaction.accounts
    .filter((account) => account.writable && account.address !== wallet)
    .map((account) => account.address);
  return [wallet, ...writable];
}

async function snapshot(
  rpc: ObservationRpc,
  addresses: readonly Address[],
): Promise<AccountsSnapshot | null> {
  try {
    return await rpc.getAccounts(addresses);
  } catch {
    // An outage or a malformed answer: a fixed code only, never the RPC's text.
    return null;
  }
}

async function simulate(
  rpc: ObservationRpc,
  wire: string,
  addresses: readonly Address[],
  slot: bigint,
): Promise<SimulationAnswer | null> {
  try {
    return await rpc.simulate(wire, addresses, slot);
  } catch {
    return null;
  }
}

/**
 * Reads the accounts, simulates the exact transaction on the browser's own
 * RPC connection, and works out what changes for the user (observeChange).
 * An RPC that fails or answers badly is `simulation_unavailable`.
 */
export async function observeTransaction(
  request: ObserveRequest,
  rpc: ObservationRpc,
): Promise<Checked<ObservedChange>> {
  const addresses = observedAddresses(request.transaction, request.wallet);
  const before = await snapshot(rpc, addresses);
  if (before === null || before.accounts.length !== addresses.length) {
    return refuse('simulation_unavailable');
  }
  const simulation = await simulate(rpc, request.transaction.wire, addresses, before.slot);
  if (simulation === null) return refuse('simulation_unavailable');
  return observeChange({ ...request, addresses, before: before.accounts, simulation });
}
