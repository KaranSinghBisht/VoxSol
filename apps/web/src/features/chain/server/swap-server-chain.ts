import 'server-only';
import type { GetMultipleAccountsApi, Rpc } from '@solana/kit';
import { createLookupTableLoader, type LookupTableLoader } from '@voxsol/solana/decode';
import { WALLET_SIGNATURES_LIMIT } from '../swap-reads';
import type { FinalizedTransaction, WalletSignature } from '../swap-reads';
import { createServerChain, type ServerChainConnection } from './server-chain';
import { callServerRpc, type ServerRpcOptions } from './server-rpc';

/**
 * The server's RPC for swaps: everything sends use (server-chain.ts), a
 * lookup table loader for the check (Jupiter's transactions name tables),
 * and the two reads that find a swap by the wallet's own signature when
 * Jupiter's gas sponsor or a market maker paid its fee: the wallet's
 * finalized transactions, and one transaction in full. Same provider, same
 * key in a header, same validating schemas (rpc-schemas.ts).
 */
export interface SwapServerChainConnection extends ServerChainConnection {
  readonly loadLookupTables: LookupTableLoader;
  walletSignatures(
    wallet: string,
    page: { readonly before: string | null; readonly minContextSlot: bigint },
  ): Promise<readonly WalletSignature[]>;
  finalizedTransaction(signature: string): Promise<FinalizedTransaction | null>;
}

/** getMultipleAccounts in Kit's calling shape, all the lookup table loader calls. */
function loaderRpc(options: ServerRpcOptions): Rpc<GetMultipleAccountsApi> {
  const rpc = {
    getMultipleAccounts: (...params: unknown[]) => ({
      send: () => callServerRpc(options, 'getMultipleAccounts', params),
    }),
  };
  // Only this method exists on it, which is all createLookupTableLoader calls.
  return rpc as unknown as Rpc<GetMultipleAccountsApi>;
}

export function createSwapServerChain(options: ServerRpcOptions): SwapServerChainConnection {
  return {
    ...createServerChain(options),
    loadLookupTables: createLookupTableLoader(loaderRpc(options)),
    walletSignatures: (wallet, page) => {
      const config = {
        commitment: 'finalized',
        limit: WALLET_SIGNATURES_LIMIT,
        minContextSlot: page.minContextSlot,
        ...(page.before === null ? {} : { before: page.before }),
      };
      return callServerRpc(options, 'getSignaturesForAddress', [wallet, config]);
    },
    finalizedTransaction: (signature) =>
      callServerRpc(options, 'getTransaction', [
        signature,
        { commitment: 'finalized', encoding: 'base64', maxSupportedTransactionVersion: 0 },
      ]),
  };
}
