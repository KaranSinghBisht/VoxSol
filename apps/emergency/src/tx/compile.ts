import {
  compileTransaction,
  getBase64EncodedWireTransaction,
  getTransactionDecoder,
  getTransactionEncoder,
  setTransactionMessageLifetimeUsingBlockhash,
  type Address,
  type Blockhash,
} from '@solana/kit';
import type { PlannedTransaction } from '@voxsol/allowance';
import { decodeTransaction, type DecodedTransaction } from '@voxsol/solana/decode';
import { sameBytes } from '../bytes';
import { fail, pass, type Check } from '../codes';

export interface FreshBlockhash {
  readonly blockhash: Blockhash;
  readonly lastValidBlockHeight: bigint;
}

export interface Compiled {
  readonly bytes: Uint8Array;
  readonly messageBytes: Uint8Array;
  readonly decoded: DecodedTransaction;
  readonly wire: string;
  readonly lastValidBlockHeight: bigint;
}

/** Plans carry no lookup tables. A table the message names is a refusal, not a fetch. */
function noTables(): Promise<Readonly<Record<Address, readonly Address[]>>> {
  return Promise.resolve({});
}

function encode(
  planned: PlannedTransaction,
  lifetime: FreshBlockhash,
): { readonly bytes: Uint8Array; readonly wire: string } | null {
  try {
    const message = setTransactionMessageLifetimeUsingBlockhash(lifetime, planned.message);
    const transaction = compileTransaction(message);
    return {
      bytes: Uint8Array.from(getTransactionEncoder().encode(transaction)),
      wire: getBase64EncodedWireTransaction(transaction),
    };
  } catch {
    return null;
  }
}

/** One fresh blockhash, then the bytes the wallet will be asked to sign. */
export async function compilePlanned(
  planned: PlannedTransaction,
  lifetime: FreshBlockhash,
): Promise<Check<Compiled>> {
  const encoded = encode(planned, lifetime);
  if (encoded === null) return fail('malformed_transaction');
  try {
    const decoded = await decodeTransaction(encoded.wire, noTables);
    if (!decoded.ok) return fail('malformed_transaction');
    const kitMessage = getTransactionDecoder().decode(encoded.bytes).messageBytes;
    if (!sameBytes(kitMessage, decoded.value.messageBytes)) return fail('malformed_transaction');
    return pass({
      bytes: encoded.bytes,
      messageBytes: Uint8Array.from(decoded.value.messageBytes),
      decoded: decoded.value,
      wire: encoded.wire,
      lastValidBlockHeight: lifetime.lastValidBlockHeight,
    });
  } catch {
    return fail('malformed_transaction');
  }
}
