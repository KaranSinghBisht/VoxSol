import 'server-only';
import type { GetMultipleAccountsApi, Rpc, SimulateTransactionApi } from '@solana/kit';
import { createObservationRpc, type ObservationRpc } from '@voxsol/solana/observe';
import * as z from 'zod';
import type { RpcMethod } from '../rpc-schemas';
import {
  callServerRpc,
  postRpc,
  readRpc,
  ServerRpcError,
  type RpcAnswer,
  type ServerRpcOptions,
} from './server-rpc';

/** A transaction that landed and was finalized: in which slot, and whether it failed. */
export interface LandedTransaction {
  readonly state: 'finalized';
  readonly slot: bigint;
  readonly failed: boolean;
}

export type ServerSignatureState =
  | { readonly state: 'not_found'; readonly contextSlot: bigint }
  | { readonly state: 'pending' }
  | LandedTransaction;

/**
 * The server's own connection to Solana (Helius), for the send steps
 * (features/send/server/deps.ts, ServerChain). One provider for every
 * call: a read that fails throws a ServerRpcError and is never asked of
 * another node, and a send is never retried anywhere.
 */
export interface ServerChainConnection {
  readonly observation: ObservationRpc;
  latestBlockhash(): Promise<{ readonly blockhash: string; readonly lastValidBlockHeight: bigint }>;
  blockHeight(commitment: 'confirmed'): Promise<bigint>;
  finalizedPoint(): Promise<{ readonly height: bigint; readonly slot: bigint }>;
  sendTransaction(signedWire: string): Promise<'accepted' | 'rejected' | 'unknown'>;
  signatureStatus(signature: string): Promise<ServerSignatureState>;
  archivedTransaction(signature: string): Promise<LandedTransaction | { readonly state: 'absent' }>;
}

type CheckerRpc = Rpc<GetMultipleAccountsApi & SimulateTransactionApi>;

/** The two methods the check calls, in Kit's calling shape, over the validating transport. */
function checkerRpc(options: ServerRpcOptions): CheckerRpc {
  const method =
    (name: RpcMethod) =>
    (...params: unknown[]) => ({ send: () => callServerRpc(options, name, params) });
  const rpc = {
    getMultipleAccounts: method('getMultipleAccounts'),
    simulateTransaction: method('simulateTransaction'),
  };
  // Only these two methods exist on it, which is all createObservationRpc calls.
  return rpc as unknown as CheckerRpc;
}

/** Agave's code for a transaction refused in preflight (rpc-client-api custom_error.rs). */
const PREFLIGHT_FAILURE = -32002n;

/** A preflight failure's data: the simulation's result, whose `err` says why. */
const PreflightData = z.object({ err: z.unknown() });

/**
 * What a sendTransaction error means. Only a preflight failure (-32002
 * carrying the simulation's error) proves the node refused the
 * transaction without forwarding it, and "already processed" means it is
 * on chain: accepted. Anything else (another code, or -32002 without a
 * simulation, which Helius also uses for "service unavailable") is unclear.
 */
function sendErrorOutcome(answer: Extract<RpcAnswer, { kind: 'error' }>) {
  if (answer.code !== PREFLIGHT_FAILURE) return 'unknown';
  const data = PreflightData.safeParse(answer.data);
  if (!data.success || data.data.err === null || data.data.err === undefined) return 'unknown';
  return data.data.err === 'AlreadyProcessed' ? 'accepted' : 'rejected';
}

/**
 * sendTransaction, once: base64, preflight on at `confirmed`, retries left
 * to the node. Not tied to the request's signal: a browser that leaves
 * right after approving must not stop a send the claim already committed.
 * A timeout, an HTTP error or a dropped connection is `unknown`, never
 * retried here or elsewhere; status.ts settles it from the chain.
 */
async function sendOnce(
  options: ServerRpcOptions,
  signedWire: string,
): Promise<'accepted' | 'rejected' | 'unknown'> {
  const unbound: ServerRpcOptions = { ...options, signal: AbortSignal.any([]) };
  const config = { encoding: 'base64', preflightCommitment: 'confirmed' };
  let answer: RpcAnswer;
  try {
    answer = await postRpc(unbound, 'sendTransaction', [signedWire, config]);
  } catch {
    return 'unknown';
  }
  return answer.kind === 'result' ? 'accepted' : sendErrorOutcome(answer);
}

type StatusEntry = {
  readonly slot: bigint;
  readonly err: unknown;
  readonly confirmationStatus: 'processed' | 'confirmed' | 'finalized' | null;
} | null;

/** A status as the steps read it: finalized only at `finalized`; processed and confirmed are pending. */
function stateOf(entry: StatusEntry, contextSlot: bigint): ServerSignatureState {
  if (entry === null) return { state: 'not_found', contextSlot };
  if (entry.confirmationStatus !== 'finalized') return { state: 'pending' };
  return { state: 'finalized', slot: entry.slot, failed: entry.err !== null };
}

/** getTransaction's answer at `finalized`: null, or the slot and whether it failed. */
const ArchivedAnswer = z
  .object({
    slot: z.bigint().nonnegative(),
    meta: z.object({ err: z.unknown() }),
  })
  .nullable();

async function archived(
  options: ServerRpcOptions,
  signature: string,
): Promise<LandedTransaction | { readonly state: 'absent' }> {
  const config = { commitment: 'finalized', encoding: 'base64', maxSupportedTransactionVersion: 0 };
  const answer = await readRpc(options, 'getTransaction', [signature, config]);
  if (answer.kind === 'error') throw new ServerRpcError('refused', 'getTransaction');
  const read = ArchivedAnswer.safeParse(answer.result);
  if (!read.success) throw new ServerRpcError('malformed', 'getTransaction');
  if (read.data === null) return { state: 'absent' };
  return { state: 'finalized', slot: read.data.slot, failed: read.data.meta.err !== null };
}

/** The server's connection over Helius, with HELIUS_API_KEY in a header (server-rpc.ts). */
export function createServerChain(options: ServerRpcOptions): ServerChainConnection {
  return {
    observation: createObservationRpc(checkerRpc(options)),
    latestBlockhash: async () => {
      const { value } = await callServerRpc(options, 'getLatestBlockhash', [
        { commitment: 'confirmed' },
      ]);
      return { blockhash: value.blockhash, lastValidBlockHeight: value.lastValidBlockHeight };
    },
    blockHeight: async (commitment) =>
      (await callServerRpc(options, 'getEpochInfo', [{ commitment }])).blockHeight,
    finalizedPoint: async () => {
      const info = await callServerRpc(options, 'getEpochInfo', [{ commitment: 'finalized' }]);
      return { height: info.blockHeight, slot: info.absoluteSlot };
    },
    sendTransaction: (signedWire) => sendOnce(options, signedWire),
    signatureStatus: async (signature) => {
      const params = [[signature], { searchTransactionHistory: true }];
      const { context, value } = await callServerRpc(options, 'getSignatureStatuses', params);
      return stateOf(value[0] ?? null, context.slot);
    },
    archivedTransaction: (signature) => archived(options, signature),
  };
}
