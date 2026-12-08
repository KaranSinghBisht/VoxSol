import { callRpcFrom, type ChainResult, type JsonRpcDeps } from './json-rpc';
import type { RpcResult } from './rpc-schemas';
import type { OracleAccount } from './sol-usd-oracle';

/**
 * Reads a swap needs from the browser's own RPC, beyond the check's: one
 * account (the price oracle), the wallet's recent finalized transactions,
 * and one finalized transaction. A swap whose fee someone else pays gets
 * its ID only at /execute, which the browser may never hear; these let it
 * find the transaction that carries its own signature (features/swap).
 */

/** One of the wallet's transactions as the node lists it, newest first. */
export type WalletSignature = RpcResult<'getSignaturesForAddress'>[number];

/** A finalized transaction as the node gives it, or null when it has none. */
export type FinalizedTransaction = NonNullable<RpcResult<'getTransaction'>>;

/** An answer, the slot the read was held to, and which endpoint gave it. */
export interface SourcedRead<T> {
  readonly value: T;
  readonly source: string;
}

/** At most this many of the wallet's transactions are listed in one read. */
export const WALLET_SIGNATURES_LIMIT = 50;

export interface SwapReads {
  /** getMultipleAccounts for one account at `confirmed`, with the slot the node answered at. */
  readAccount(address: string): Promise<ChainResult<OracleAccount | null>>;
  /**
   * getSignaturesForAddress(wallet) at `finalized`, from a node at least at
   * `minContextSlot`: the newest WALLET_SIGNATURES_LIMIT, newest first.
   */
  walletSignatures(
    wallet: string,
    minContextSlot: bigint,
  ): Promise<ChainResult<SourcedRead<readonly WalletSignature[]>>>;
  /** getTransaction at `finalized`, base64, version 0 allowed. */
  finalizedTransaction(
    signature: string,
  ): Promise<ChainResult<SourcedRead<FinalizedTransaction | null>>>;
}

export function createSwapReads(urls: readonly string[], deps: JsonRpcDeps = {}): SwapReads {
  return {
    async readAccount(address) {
      const params = [[address], { encoding: 'base64', commitment: 'confirmed' }];
      const answer = await callRpcFrom(urls, 'getMultipleAccounts', params, deps);
      if (!answer.ok) return answer;
      const { context, value } = answer.value.result;
      const account = value[0] ?? null;
      if (account === null) return { ok: true, value: null };
      return {
        ok: true,
        value: { owner: account.owner, data: account.data[0], contextSlot: context.slot },
      };
    },
    async walletSignatures(wallet, minContextSlot) {
      const config = { commitment: 'finalized', limit: WALLET_SIGNATURES_LIMIT, minContextSlot };
      const answer = await callRpcFrom(urls, 'getSignaturesForAddress', [wallet, config], deps);
      if (!answer.ok) return answer;
      return { ok: true, value: { value: answer.value.result, source: answer.value.source } };
    },
    async finalizedTransaction(signature) {
      const config = {
        commitment: 'finalized',
        encoding: 'base64',
        maxSupportedTransactionVersion: 0,
      };
      const answer = await callRpcFrom(urls, 'getTransaction', [signature, config], deps);
      if (!answer.ok) return answer;
      return { ok: true, value: { value: answer.value.result, source: answer.value.source } };
    },
  };
}
