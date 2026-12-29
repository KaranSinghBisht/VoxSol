import type { Address, Base64EncodedWireTransaction, Blockhash, Signature } from '@solana/kit';
import { createObservationRpc, type ObservationRpc } from '@voxsol/solana/observe';
import type { ChainStatus } from '../follow';
import { readInChunks, type AccountSnapshot } from '../rpc/chunk';
import { openRpc } from '../rpc/timed';
import { statusFromPoint, type FinalizedPoint, type StatusRead } from './status';

export interface Chain {
  readonly observe: ObservationRpc;
  genesis(): Promise<string | null>;
  latestBlockhash(): Promise<{
    readonly blockhash: Blockhash;
    readonly lastValidBlockHeight: bigint;
  } | null>;
  rent(dataLength: number): Promise<bigint | null>;
  accounts(addresses: readonly Address[]): Promise<AccountSnapshot | null>;
  send(wire: string): Promise<string | null>;
  signature(signature: string): Promise<ChainStatus | null>;
  finalizedHeight(): Promise<bigint | null>;
}

type Rpc = ReturnType<typeof openRpc>;

/**
 * The page's node. Account reads are ten at a time, which is what PublicNode
 * allows. The address is kept only in this object. `within` is how long the
 * node has to answer each call (rpc/timed.ts).
 */
export function openChain(url: string, within?: number): Chain {
  const rpc = openRpc(url, within);
  const inner = createObservationRpc(rpc);
  return {
    observe: {
      getAccounts: async (addresses) => {
        const snap = await readAccounts(inner, addresses);
        if (snap === null) throw new Error('unavailable');
        return snap;
      },
      simulate: (wire, addresses, slot) => inner.simulate(wire, addresses, slot),
    },
    genesis: () => genesisOf(rpc),
    latestBlockhash: () => latest(rpc),
    rent: (dataLength) => rentOf(rpc, dataLength),
    accounts: (addresses) => readAccounts(inner, addresses),
    send: (wire) => sendWire(rpc, wire),
    signature: (signature) => signatureOf(rpc, signature),
    finalizedHeight: () => heightOf(rpc),
  };
}

async function readAccounts(
  inner: ObservationRpc,
  addresses: readonly Address[],
): Promise<AccountSnapshot | null> {
  return readInChunks(async (slice) => {
    try {
      return await inner.getAccounts(slice);
    } catch {
      return null;
    }
  }, addresses);
}

async function genesisOf(rpc: Rpc): Promise<string | null> {
  try {
    return await rpc.getGenesisHash().send();
  } catch {
    return null;
  }
}

async function latest(rpc: Rpc) {
  try {
    const response = await rpc.getLatestBlockhash({ commitment: 'confirmed' }).send();
    return {
      blockhash: response.value.blockhash,
      lastValidBlockHeight: response.value.lastValidBlockHeight,
    };
  } catch {
    return null;
  }
}

async function rentOf(rpc: Rpc, dataLength: number) {
  try {
    return await rpc.getMinimumBalanceForRentExemption(BigInt(dataLength)).send();
  } catch {
    return null;
  }
}

async function sendWire(rpc: Rpc, wire: string) {
  try {
    const signature = await rpc
      .sendTransaction(wire as Base64EncodedWireTransaction, {
        encoding: 'base64',
        skipPreflight: true,
        preflightCommitment: 'confirmed',
      })
      .send();
    return signature;
  } catch {
    return null;
  }
}

async function heightOf(rpc: Rpc) {
  try {
    return await rpc.getBlockHeight({ commitment: 'finalized' }).send();
  } catch {
    return null;
  }
}

async function pointOf(rpc: Rpc): Promise<FinalizedPoint | null> {
  try {
    const info = await rpc.getEpochInfo({ commitment: 'finalized' }).send();
    return { height: info.blockHeight, slot: info.absoluteSlot };
  } catch {
    return null;
  }
}

async function signatureRead(rpc: Rpc, signature: string): Promise<StatusRead | null> {
  try {
    const response = await rpc
      .getSignatureStatuses([signature as Signature], { searchTransactionHistory: true })
      .send();
    return { slot: response.context.slot, value: response.value[0] ?? null };
  } catch {
    return null;
  }
}

/** The finalized point first, then the status. A lagging status is not "absent". */
async function signatureOf(rpc: Rpc, signature: string): Promise<ChainStatus | null> {
  try {
    return await statusFromPoint(
      () => pointOf(rpc),
      () => signatureRead(rpc, signature),
    );
  } catch {
    return null;
  }
}
