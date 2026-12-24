import { signBytes, type Address } from '@solana/kit';
import { buildSignedMessage } from '@voxsol/solana/message';
import type { Signer } from '../use-signer';

interface KeyedWallet {
  readonly keys: { readonly privateKey: CryptoKey };
  readonly address: Address;
}

/**
 * What useSigner gives a screen once the wallet can sign: messages signed
 * by a real key, counted. Transactions and permits fail unless a test says
 * what they do.
 */
export function readySigner(
  { keys, address }: KeyedWallet,
  over: Partial<Signer> = {},
): Signer & { asked: number } {
  const signer = {
    asked: 0,
    status: 'ready',
    wallet: address,
    signMessage: async (message) => {
      signer.asked += 1;
      const built = buildSignedMessage(message);
      if (!built.ok) throw new Error(built.problem);
      const signature = Uint8Array.from(await signBytes(keys.privateKey, built.value));
      const timing = { mfaMs: 1, signMs: 1 };
      return { ok: true, value: { bytes: built.value, signature }, timing };
    },
    signCheckedTransaction: () => Promise.reject(new Error('not asked for')),
    signAllowance: () => Promise.reject(new Error('not asked for')),
    ...over,
  } as Signer & { asked: number };
  return signer;
}
