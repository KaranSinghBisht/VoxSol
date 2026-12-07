import { getBase58Decoder, getBase64Encoder, getTransactionDecoder } from '@solana/kit';
import { JupiterError } from './errors';

/**
 * Reads only the signature slots of a wire transaction: which accounts must
 * sign, in order, and whether each has signed. Instructions are left to the
 * transaction checker. This is what the order facts need to say who pays the
 * network fee and who else has signed.
 */

/** Solana's packet limit: a v0 transaction is at most 1,232 bytes. */
const MAX_V0_BYTES = 1232;

/** The first message byte of a v0 transaction: the version flag (0x80) plus 0. */
const V0_PREFIX = 0x80;

export interface SignerSlot {
  readonly address: string;
  /** The signature, base58, or null while the slot is empty. */
  readonly signature: string | null;
}

export interface DecodedTransaction {
  /** The message every signer signs. Two transactions are the same swap only if these match. */
  readonly messageBytes: Uint8Array;
  /** Required signers in order. The first pays the network fee. */
  readonly signers: readonly SignerSlot[];
}

/**
 * Decodes a base64 v0 transaction, or throws
 * JupiterError('transaction_unreadable'). Kit's own error is dropped: its
 * context can quote the bytes.
 */
export function decodeTransaction(base64: string): DecodedTransaction {
  let decoded: ReturnType<ReturnType<typeof getTransactionDecoder>['decode']>;
  try {
    const bytes = getBase64Encoder().encode(base64);
    if (bytes.length > MAX_V0_BYTES) throw new RangeError('too long');
    decoded = getTransactionDecoder().decode(bytes);
  } catch {
    throw new JupiterError('transaction_unreadable', { detail: 'not a transaction' });
  }
  const messageBytes = Uint8Array.from(decoded.messageBytes);
  if (messageBytes[0] !== V0_PREFIX) {
    throw new JupiterError('transaction_unreadable', { detail: 'not version 0' });
  }
  const base58 = getBase58Decoder();
  const signers = Object.entries(decoded.signatures).map(([address, signature]) => ({
    address,
    signature: signature === null ? null : base58.decode(signature),
  }));
  if (signers.length === 0) {
    throw new JupiterError('transaction_unreadable', { detail: 'no signers' });
  }
  return { messageBytes, signers };
}

/** True when both transactions carry exactly the same message. */
export function sameMessage(a: DecodedTransaction, b: DecodedTransaction): boolean {
  if (a.messageBytes.length !== b.messageBytes.length) return false;
  return a.messageBytes.every((byte, index) => byte === b.messageBytes[index]);
}
