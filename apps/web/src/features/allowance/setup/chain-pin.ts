import type { Address } from '@solana/kit';
import type { BrowserChain } from '@/features/chain/browser-chain';
import { swigPin, type PinAccount, type PinResult } from '../pin';

async function readPinAccount(
  chain: BrowserChain,
  address: Address,
  dataSlice?: { readonly offset: number; readonly length: number },
): Promise<PinAccount> {
  const read = await chain.getAccountInfo(address, dataSlice);
  if (!read.ok) throw new Error('The pin could not be read.');
  return {
    account: read.value.value,
    contextSlot: read.value.contextSlot,
    source: read.value.source,
  };
}

/** The pin, read through the browser's own RPC. The gate never imports this module. */
export function setupPin(chain: BrowserChain): () => Promise<PinResult> {
  return () =>
    swigPin({
      program: (address) => readPinAccount(chain, address),
      programData: (address, dataSlice) => readPinAccount(chain, address, dataSlice),
    });
}
