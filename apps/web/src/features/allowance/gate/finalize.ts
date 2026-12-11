import {
  compileTransaction,
  getBase64EncodedWireTransaction,
  getTransactionDecoder,
  getTransactionEncoder,
  setTransactionMessageLifetimeUsingBlockhash,
  type Blockhash,
} from '@solana/kit';
import type { PlannedTransaction } from '@voxsol/allowance';
import { decodeTransaction, type DecodedTransaction } from '@voxsol/solana/decode';
import { copyBytes, sameBytes } from './bytes';
import type { GateCode } from './constants';
import type { AllowanceChain } from './types';

export interface CompiledExit {
  readonly bytes: Uint8Array;
  readonly messageBytes: Uint8Array;
  readonly decoded: DecodedTransaction;
  readonly lastValidBlockHeight: bigint;
}

export type CompileResult =
  | { readonly ok: true; readonly value: CompiledExit }
  | { readonly ok: false; readonly code: GateCode };

type Lifetime = { readonly blockhash: Blockhash; readonly lastValidBlockHeight: bigint };
type Compiler = Pick<AllowanceChain, 'check'>;

type Built =
  | { readonly ok: true; readonly bytes: Uint8Array; readonly wire: string }
  | { readonly ok: false; readonly code: 'malformed_transaction' };

/**
 * Kit throws when a message cannot be serialized. That throw is a refusal
 * with a fixed code. Nothing about the throw is shown.
 */
function encode(planned: PlannedTransaction, lifetime: Lifetime): Built {
  try {
    const message = setTransactionMessageLifetimeUsingBlockhash(lifetime, planned.message);
    const transaction = compileTransaction(message);
    const wire = getBase64EncodedWireTransaction(transaction);
    const bytes = copyBytes(Uint8Array.from(getTransactionEncoder().encode(transaction)));
    return { ok: true, bytes, wire };
  } catch {
    return { ok: false, code: 'malformed_transaction' };
  }
}

async function build(
  planned: PlannedTransaction,
  chain: Compiler,
  lifetime: Lifetime,
): Promise<CompileResult> {
  const encoded = encode(planned, lifetime);
  if (!encoded.ok) return encoded;
  let kitMessage: ArrayLike<number>;
  let decoded;
  try {
    decoded = await decodeTransaction(encoded.wire, chain.check.loadLookupTables);
    kitMessage = getTransactionDecoder().decode(encoded.bytes).messageBytes;
  } catch {
    return { ok: false, code: 'malformed_transaction' };
  }
  if (!decoded.ok) return { ok: false, code: 'malformed_transaction' };
  if (!sameBytes(kitMessage, decoded.value.messageBytes)) {
    return { ok: false, code: 'malformed_transaction' };
  }
  return {
    ok: true,
    value: {
      bytes: encoded.bytes,
      messageBytes: copyBytes(decoded.value.messageBytes),
      decoded: decoded.value,
      lastValidBlockHeight: lifetime.lastValidBlockHeight,
    },
  };
}

/** One blockhash, then nothing else is added. These bytes are what the passkey will sign. */
export async function compileExit(
  planned: PlannedTransaction,
  chain: Pick<AllowanceChain, 'getLatestBlockhash' | 'check'>,
): Promise<CompileResult> {
  const latest = await chain.getLatestBlockhash();
  if (!latest.ok) return { ok: false, code: 'chain_unavailable' };
  return build(planned, chain, {
    blockhash: latest.value.blockhash,
    lastValidBlockHeight: latest.value.lastValidBlockHeight,
  });
}
