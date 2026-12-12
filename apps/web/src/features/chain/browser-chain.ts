import type { Blockhash, GetMultipleAccountsApi, Rpc, SimulateTransactionApi } from '@solana/kit';
import { getBase64Encoder, type Address } from '@solana/kit';
import { createLookupTableLoader, type LookupTableLoader } from '@voxsol/solana/decode';
import { createObservationRpc, type ObservationRpc, type RawAccount } from '@voxsol/solana/observe';
import type { CheckDependencies } from '@voxsol/solana/verify';
import { historyWindowOf } from './endpoints';
import { runSimulateExact, type ExactResult, type SimulateExactRequest } from './simulate-exact';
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
 * One performance sample. `slot` is where it was taken (the list is newest
 * first). numSlots and samplePeriodSecs are what estimateSlotTime reads.
 */
export interface PerformanceSample {
  readonly slot: bigint;
  readonly numSlots: bigint;
  readonly samplePeriodSecs: bigint;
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
  /**
   * getAccountInfo for one address, with an optional data slice, at `confirmed`.
   * `minContextSlot` asks the node to answer from that slot or later.
   */
  getAccountInfo(
    address: Address,
    dataSlice?: { readonly offset: number; readonly length: number },
    minContextSlot?: bigint,
  ): Promise<ChainResult<Sourced<RawAccount | null>>>;
  /** getRecentPerformanceSamples(30), for estimateSlotTime. */
  getRecentPerformanceSamples(): Promise<ChainResult<readonly PerformanceSample[]>>;
  /** getMinimumBalanceForRentExemption for a data length. */
  getMinimumBalanceForRentExemption(dataLength: number): Promise<ChainResult<bigint>>;
  /**
   * Read the accounts, then simulate this exact unsigned transaction at that
   * read's slot. The config bytes and the observation come from that one simulation.
   */
  simulateExact(request: SimulateExactRequest): Promise<ExactResult>;
  /** sendTransaction for signed base64, skipPreflight off, at `confirmed`. */
  sendTransaction(encodedTransaction: string): Promise<ChainResult<string>>;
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
 * A getAccountInfo account as the browser sees it. The schema has already
 * accepted the string; Kit's encoder still throws when it is not base64.
 * That throw must become the layer's malformed result, not an exception.
 * Empty data is valid and decodes to no bytes.
 */
function rawAccountOf(
  account: {
    readonly data: readonly [string, 'base64'];
    readonly executable: boolean;
    readonly lamports: bigint;
    readonly owner: Address;
  } | null,
): RawAccount | null | 'malformed' {
  if (account === null) return null;
  let data: Uint8Array;
  try {
    data = Uint8Array.from(getBase64Encoder().encode(account.data[0]));
  } catch {
    return 'malformed';
  }
  return {
    lamports: account.lamports,
    programOwner: account.owner,
    executable: account.executable,
    data,
  };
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

type DataSlice = { readonly offset: number; readonly length: number };

/** getAccountInfo at confirmed, optionally a byte slice, as a raw account. */
async function readAccountInfo(
  urls: readonly string[],
  deps: JsonRpcDeps,
  accountAddress: Address,
  dataSlice: DataSlice | undefined,
  minContextSlot?: bigint,
): Promise<ChainResult<Sourced<RawAccount | null>>> {
  const config = {
    commitment: 'confirmed',
    encoding: 'base64',
    ...(dataSlice === undefined ? {} : { dataSlice }),
    ...(minContextSlot === undefined ? {} : { minContextSlot }),
  };
  const answer = await callRpcFrom(urls, 'getAccountInfo', [accountAddress, config], deps);
  if (!answer.ok) return answer;
  const { result, source } = answer.value;
  const value = rawAccountOf(result.value);
  if (value === 'malformed') return { ok: false, failure: 'malformed' };
  // A slice answer longer than the slice asked for is not that slice.
  if (value !== null && dataSlice !== undefined && value.data.length > dataSlice.length) {
    return { ok: false, failure: 'malformed' };
  }
  return { ok: true, value: { value, contextSlot: result.context.slot, source } };
}

/** sendTransaction: base64, preflight on, confirmed. maxRetries is left unset. */
function submitTransaction(
  urls: readonly string[],
  deps: JsonRpcDeps,
  encodedTransaction: string,
): Promise<ChainResult<string>> {
  return callRpc(
    urls,
    'sendTransaction',
    [
      encodedTransaction,
      { encoding: 'base64', skipPreflight: false, preflightCommitment: 'confirmed' },
    ],
    deps,
  );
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
    getAccountInfo: (accountAddress, dataSlice, minContextSlot) =>
      readAccountInfo(urls, deps, accountAddress, dataSlice, minContextSlot),
    getRecentPerformanceSamples: () => callRpc(urls, 'getRecentPerformanceSamples', [30], deps),
    getMinimumBalanceForRentExemption: (dataLength) =>
      callRpc(urls, 'getMinimumBalanceForRentExemption', [dataLength], deps),
    simulateExact: (request) => runSimulateExact(rpcForCheck, request),
    sendTransaction: (encodedTransaction) => submitTransaction(urls, deps, encodedTransaction),
    // A swap's reads (swap-reads.ts): the oracle, and finding a transaction by its signature.
    ...createSwapReads(urls, deps),
  };
}
