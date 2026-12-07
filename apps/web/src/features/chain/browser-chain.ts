import type { Blockhash, GetMultipleAccountsApi, Rpc, SimulateTransactionApi } from '@solana/kit';
import { createLookupTableLoader, type LookupTableLoader } from '@voxsol/solana/decode';
import { createObservationRpc, type ObservationRpc } from '@voxsol/solana/observe';
import type { CheckDependencies } from '@voxsol/solana/verify';
import { callRpc, type ChainFailure, type ChainResult, type JsonRpcDeps } from './json-rpc';
import type { RpcMethod } from './rpc-schemas';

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

/**
 * The browser's own connection to Solana: everything the transaction check
 * needs from a chain, on the endpoints this page was given, never VoxSol's
 * server. `check` goes straight into checkTransaction. After a signature,
 * the browser reads where it stands itself (getSignatureStatus and
 * getFinalizedBlockHeight), so a server's word alone never says a send went
 * through, or that nothing left the wallet.
 */
export interface BrowserChain {
  readonly check: CheckDependencies;
  getLatestBlockhash(): Promise<ChainResult<LatestBlockhash>>;
  /** getSignatureStatuses([signature], { searchTransactionHistory: true }). */
  getSignatureStatus(signature: string): Promise<ChainResult<SignatureSeen>>;
  /** getBlockHeight at `finalized`. */
  getFinalizedBlockHeight(): Promise<ChainResult<bigint>>;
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

/**
 * The two methods the checker's own adapters call, in Kit's calling shape
 * (`rpc.method(...params).send()`), over the validating transport. The
 * request parameters are the ones @voxsol/solana chose and tests (base64,
 * `confirmed`, sigVerify off, the post-state accounts), not a copy of them.
 */
function checkerRpc(urls: readonly string[], deps: JsonRpcDeps): CheckerRpc {
  const method =
    (name: RpcMethod) =>
    (...params: unknown[]) => ({
      send: async () => {
        const answer = await callRpc(urls, name, params, deps);
        if (!answer.ok) throw new ChainUnavailableError(answer.failure);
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

export function createBrowserChain(urls: readonly string[], deps: JsonRpcDeps = {}): BrowserChain {
  const rpc = checkerRpc(urls, deps);
  const rpcForCheck: ObservationRpc = createObservationRpc(rpc);
  const loadLookupTables: LookupTableLoader = createLookupTableLoader(rpc);
  return {
    check: { rpc: rpcForCheck, loadLookupTables },
    async getLatestBlockhash() {
      const answer = await callRpc(urls, 'getLatestBlockhash', [{ commitment: 'confirmed' }], deps);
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
    },
    async getSignatureStatus(signature) {
      const params = [[signature], { searchTransactionHistory: true }];
      const answer = await callRpc(urls, 'getSignatureStatuses', params, deps);
      if (!answer.ok) return answer;
      return { ok: true, value: seenOf(answer.value.value[0] ?? null) };
    },
    getFinalizedBlockHeight: () =>
      callRpc(urls, 'getBlockHeight', [{ commitment: 'finalized' }], deps),
  };
}
