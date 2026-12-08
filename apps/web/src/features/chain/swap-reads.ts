import { addressHistoryWindowOf } from './endpoints';
import { callRpcFrom, type ChainResult, type JsonRpcDeps } from './json-rpc';
import type { OtherVersion, RpcResult } from './rpc-schemas';
import { CLOCK_SYSVAR, PYTH_SOL_USD_ACCOUNT, type OracleRead } from './sol-usd-oracle';

/**
 * Reads a swap needs from the browser's own RPC, beyond the check's: one
 * account (the price oracle), the wallet's recent finalized transactions,
 * and one finalized transaction. A swap whose fee someone else pays gets
 * its ID only at /execute, which the browser may never hear; these let it
 * find the transaction that carries its own signature (features/swap).
 */

/** One of the wallet's transactions as the node lists it, newest first. */
export type WalletSignature = RpcResult<'getSignaturesForAddress'>[number];

/** What getTransaction answered: none, a transaction of another version (never ours), or one in full. */
export type TransactionRead = RpcResult<'getTransaction'>;

/** A finalized transaction of the version the app issues, in full. */
export type FinalizedTransaction = Exclude<NonNullable<TransactionRead>, OtherVersion>;

/** Whether a read transaction is of another version than the app issues, and so not one of ours. */
export function otherVersion(read: NonNullable<TransactionRead>): read is OtherVersion {
  return 'otherVersion' in read;
}

/** An answer, the slot the read was held to, and which endpoint gave it. */
export interface SourcedRead<T> {
  readonly value: T;
  readonly source: string;
}

/** At most this many of the wallet's transactions are listed in one read. */
export const WALLET_SIGNATURES_LIMIT = 50;

export interface SwapReads {
  /**
   * The SOL/USD feed and the Clock sysvar in one getMultipleAccounts at
   * `confirmed`, from a node at least at `minContextSlot` (the check's
   * simulation slot), so a lagging node can't serve an older state.
   */
  readOracle(minContextSlot: bigint | null): Promise<ChainResult<OracleRead>>;
  /**
   * getSignaturesForAddress(wallet) at `finalized`, from a node at least at
   * `minContextSlot`: the newest WALLET_SIGNATURES_LIMIT, newest first.
   */
  walletSignatures(
    wallet: string,
    minContextSlot: bigint,
    before?: string | null,
  ): Promise<ChainResult<SourcedRead<readonly WalletSignature[]>>>;
  /** How many blocks back the endpoint at `source` lists an address's history (endpoints.ts). */
  addressHistoryWindow(source: string): bigint | null;
  /** getTransaction at `finalized`, base64, version 0 allowed. */
  finalizedTransaction(signature: string): Promise<ChainResult<SourcedRead<TransactionRead>>>;
}

export function createSwapReads(urls: readonly string[], deps: JsonRpcDeps = {}): SwapReads {
  return {
    async readOracle(minContextSlot) {
      const config = {
        encoding: 'base64',
        commitment: 'confirmed',
        ...(minContextSlot === null ? {} : { minContextSlot }),
      };
      const params = [[PYTH_SOL_USD_ACCOUNT, CLOCK_SYSVAR], config];
      const answer = await callRpcFrom(urls, 'getMultipleAccounts', params, deps);
      if (!answer.ok) return answer;
      const { context, value } = answer.value.result;
      // A node behind the slot it was asked to be at broke its promise.
      if (minContextSlot !== null && context.slot < minContextSlot) {
        return { ok: false, failure: 'malformed' };
      }
      const [feed, clock] = value.map((account) =>
        account === null ? null : { owner: account.owner, data: account.data[0] },
      );
      return {
        ok: true,
        value: { feed: feed ?? null, clock: clock ?? null, contextSlot: context.slot },
      };
    },
    addressHistoryWindow: addressHistoryWindowOf,
    async walletSignatures(wallet, minContextSlot, before = null) {
      const config = {
        commitment: 'finalized',
        limit: WALLET_SIGNATURES_LIMIT,
        minContextSlot,
        ...(before === null ? {} : { before }),
      };
      const answer = await callRpcFrom(urls, 'getSignaturesForAddress', [wallet, config], deps);
      if (!answer.ok) return answer;
      return { ok: true, value: { value: answer.value.result, source: answer.value.source } };
    },
    async finalizedTransaction(signature) {
      const config = {
        commitment: 'finalized',
        encoding: 'base64',
        // Strangers' transactions in the wallet's history may be version 1.
        maxSupportedTransactionVersion: 1,
      };
      const answer = await callRpcFrom(urls, 'getTransaction', [signature, config], deps);
      if (!answer.ok) return answer;
      return { ok: true, value: { value: answer.value.result, source: answer.value.source } };
    },
  };
}
