import type { Blockhash, GetMultipleAccountsApi, Rpc, SimulateTransactionApi } from '@solana/kit';
import { createLookupTableLoader, type LookupTableLoader } from '@voxsol/solana/decode';
import { createObservationRpc, type ObservationRpc } from '@voxsol/solana/observe';
import type { CheckDependencies } from '@voxsol/solana/verify';
import { historyWindowOf } from './endpoints';
import {
  callRpc,
  callRpcFrom,
  type ChainFailure,
  type ChainResult,
  type JsonRpcDeps,
} from './json-rpc';
import type { RpcMethod } from './rpc-schemas';
import { createSwapReads, type SwapReads } from './swap-reads';

/** The newest blockhash at `confirmed`, and the block height after which it expires. */
export interface LatestBlockhash {
  readonly blockhash: Blockhash;
  readonly lastValidBlockHeight: bigint;
  readonly slot: bigint;
}

/**
 * Where a signature stands, as this browser's own RPC sees it, with the
 * cluster's history searched: unknown, landed but not yet finalized, or
 * finalized (with whether the transaction failed; its error is never kept).
 */
export type SignatureSeen =
  | { readonly state: 'not_found' }
  | { readonly state: 'pending' }
  | { readonly state: 'finalized'; readonly failed: boolean };

/** An answer, the slot the node answered at, and which endpoint gave it. */
export interface Sourced<T> {
  readonly value: T;
  readonly contextSlot: bigint;
  readonly source: string;
}

/** The finalized chain's tip: its block height, read together with its slot. */
export interface FinalizedPoint {
  readonly height: bigint;
}

/**
 * The browser's own connection to Solana: everything the transaction check
 * needs from a chain, on the endpoints this page was given, never VoxSol's
 * server. `check` goes straight into checkTransaction. After a signature,
 * the browser reads where it stands itself, so a server's word alone never
 * says a send went through, or that nothing left the wallet.
 */
export interface BrowserChain extends SwapReads {
  readonly check: CheckDependencies;
  /** The newest blockhash at `confirmed`, from a node at `minContextSlot` or later when given. */
  getLatestBlockhash(minContextSlot?: bigint): Promise<ChainResult<LatestBlockhash>>;
  /**
   * The highest slot any simulation of the check has run at on this
   * connection, or null before any: the latest check's slot or later, so a
   * read asked to be at least this far along is never behind it.
   */
  simulationSlot(): bigint | null;
  /** getSignatureStatuses([signature], { searchTransactionHistory: true }), with its context slot. */
  getSignatureStatus(signature: string): Promise<ChainResult<Sourced<SignatureSeen>>>;
  /** getEpochInfo at `finalized`: the finalized block height and the slot it is true at. */
  getFinalizedPoint(): Promise<ChainResult<Sourced<FinalizedPoint>>>;
  /** How many blocks back the endpoint at `source` proves "not found" (endpoints.ts). */
  historyWindow(source: string): bigint | null;
}

function seenOf(status: { err: unknown; confirmationStatus: string | null } | null): SignatureSeen {
  if (status === null) return { state: 'not_found' };
  if (status.confirmationStatus !== 'finalized') return { state: 'pending' };
  return { state: 'finalized', failed: status.err !== null };
}

/** Thrown into the checker, which turns any throw into a fixed refusal code. */
export class ChainUnavailableError extends Error {
  readonly failure: ChainFailure;
  constructor(failure: ChainFailure) {
    super(`The browser's Solana RPC gave no usable answer (${failure}).`);
    this.name = 'ChainUnavailableError';
    this.failure = failure;
  }
}

type CheckerRpc = Rpc<GetMultipleAccountsApi & SimulateTransactionApi>;

/** The slot each answer of a method was given at, when it carries a context. */
function contextSlotOf(result: unknown): bigint | null {
  if (typeof result !== 'object' || result === null || !('context' in result)) return null;
  const { context } = result as { context: { slot?: unknown } };
  return typeof context.slot === 'bigint' ? context.slot : null;
}

/**
 * The two methods the checker's own adapters call, in Kit's calling shape
 * (`rpc.method(...params).send()`), over the validating transport. The
 * request parameters are the ones @voxsol/solana chose and tests (base64,
 * `confirmed`, sigVerify off, the post-state accounts), not a copy of them.
 * `onSimulated` hears the slot each simulation ran at.
 */
function checkerRpc(
  urls: readonly string[],
  deps: JsonRpcDeps,
  onSimulated: (slot: bigint | null) => void,
): CheckerRpc {
  const method =
    (name: RpcMethod) =>
    (...params: unknown[]) => ({
      send: async () => {
        const answer = await callRpc(urls, name, params, deps);
        if (!answer.ok) throw new ChainUnavailableError(answer.failure);
        if (name === 'simulateTransaction') onSimulated(contextSlotOf(answer.value));
        return answer.value;
      },
    });
  const rpc = {
    getMultipleAccounts: method('getMultipleAccounts'),
    simulateTransaction: method('simulateTransaction'),
  };
  // Only these two methods exist on it, which is all the adapters below call.
  return rpc as unknown as CheckerRpc;
}

async function latestBlockhash(
  urls: readonly string[],
  deps: JsonRpcDeps,
  minContextSlot: bigint | undefined,
): Promise<ChainResult<LatestBlockhash>> {
  const config = minContextSlot === undefined ? {} : { minContextSlot };
  const params = [{ commitment: 'confirmed', ...config }];
  const answer = await callRpc(urls, 'getLatestBlockhash', params, deps);
  if (!answer.ok) return answer;
  const { context, value } = answer.value;
  return {
    ok: true,
    value: {
      blockhash: value.blockhash,
      lastValidBlockHeight: value.lastValidBlockHeight,
      slot: context.slot,
    },
  };
}

export function createBrowserChain(urls: readonly string[], deps: JsonRpcDeps = {}): BrowserChain {
  let simulated: bigint | null = null;
  const rpc = checkerRpc(urls, deps, (slot) => {
    if (slot !== null && (simulated === null || slot > simulated)) simulated = slot;
  });
  const rpcForCheck: ObservationRpc = createObservationRpc(rpc);
  const loadLookupTables: LookupTableLoader = createLookupTableLoader(rpc);
  return {
    check: { rpc: rpcForCheck, loadLookupTables },
    getLatestBlockhash: (minContextSlot) => latestBlockhash(urls, deps, minContextSlot),
    simulationSlot: () => simulated,
    async getSignatureStatus(signature) {
      const params = [[signature], { searchTransactionHistory: true }];
      const answer = await callRpcFrom(urls, 'getSignatureStatuses', params, deps);
      if (!answer.ok) return answer;
      const { result, source } = answer.value;
      const value = seenOf(result.value[0] ?? null);
      return { ok: true, value: { value, contextSlot: result.context.slot, source } };
    },
    async getFinalizedPoint() {
      const answer = await callRpcFrom(urls, 'getEpochInfo', [{ commitment: 'finalized' }], deps);
      if (!answer.ok) return answer;
      const { result, source } = answer.value;
      const value = { height: result.blockHeight };
      return { ok: true, value: { value, contextSlot: result.absoluteSlot, source } };
    },
    historyWindow: historyWindowOf,
    // A swap's reads (swap-reads.ts): the oracle, and finding a transaction by its signature.
    ...createSwapReads(urls, deps),
  };
}
