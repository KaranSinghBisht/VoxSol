import {
  getBase58Decoder,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
} from '@solana/kit';
import { JupiterError } from './errors';

/**
 * Reads only the signature slots and the blockhash of a wire transaction:
 * which accounts must sign, in order, whether each has signed, and the
 * blockhash that bounds when it can land. Instructions are left to the
 * transaction checker.
 */

/** Solana's packet limit: a v0 transaction is at most 1,232 bytes. */
const MAX_V0_BYTES = 1232;

export interface SignerSlot {
  readonly address: string;
  /** The signature, base58, or null while the slot is empty. */
  readonly signature: string | null;
}

export interface DecodedTransaction {
  /** The message every signer signs. Two transactions are the same swap only if these match. */
  readonly messageBytes: Uint8Array;
  /**
   * Required signers in slot order, each slot bound to the message's own
   * account key at the same position. The first pays the network fee.
   */
  readonly signers: readonly SignerSlot[];
  /** The message's recent blockhash, base58: once it expires, the transaction can never land. */
  readonly recentBlockhash: string;
}

type DecodedWire = ReturnType<ReturnType<typeof getTransactionDecoder>['decode']>;
type DecodedMessage = ReturnType<ReturnType<typeof getCompiledTransactionMessageDecoder>['decode']>;

/**
 * Decodes a base64 v0 transaction, or throws
 * JupiterError('transaction_unreadable'). Kit's own error is dropped: its
 * context can quote the bytes.
 */
export function decodeTransaction(base64: string): DecodedTransaction {
  let wire: DecodedWire;
  let message: DecodedMessage;
  try {
    const bytes = getBase64Encoder().encode(base64);
    if (bytes.length > MAX_V0_BYTES) throw new RangeError('too long');
    wire = getTransactionDecoder().decode(bytes);
    message = getCompiledTransactionMessageDecoder().decode(wire.messageBytes);
  } catch {
    throw new JupiterError('transaction_unreadable', { detail: 'not a transaction' });
  }
  if (message.version !== 0) {
    throw new JupiterError('transaction_unreadable', { detail: 'not version 0' });
  }
  return {
    messageBytes: Uint8Array.from(wire.messageBytes),
    signers: signerSlots(wire, message),
    recentBlockhash: message.lifetimeToken,
  };
}

/**
 * Slot i belongs to the message's account key i, for each of the
 * `numSignerAccounts` signers. Kit's signature map must list exactly those
 * keys in that order; anything else is refused rather than guessed at.
 */
function signerSlots(wire: DecodedWire, message: DecodedMessage): readonly SignerSlot[] {
  const keys = message.staticAccounts.slice(0, message.header.numSignerAccounts);
  const mapped = Object.keys(wire.signatures);
  const bound = keys.length > 0 && keys.length === mapped.length;
  if (!bound || keys.some((key, index) => mapped[index] !== key)) {
    throw new JupiterError('transaction_unreadable', { detail: 'signatures do not match signers' });
  }
  const base58 = getBase58Decoder();
  return Object.freeze(
    keys.map((address) => {
      const signature = wire.signatures[address] ?? null;
      return { address, signature: signature === null ? null : base58.decode(signature) };
    }),
  );
}

/** True when both transactions carry exactly the same message. */
export function sameMessage(a: DecodedTransaction, b: DecodedTransaction): boolean {
  if (a.messageBytes.length !== b.messageBytes.length) return false;
  return a.messageBytes.every((byte, index) => byte === b.messageBytes[index]);
}
