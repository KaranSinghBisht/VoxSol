import {
  fixDecoderSize,
  getArrayDecoder,
  getBase64Encoder,
  getBytesDecoder,
  getCompiledTransactionMessageDecoder,
  getCompiledTransactionMessageEncoder,
  getShortU16Decoder,
  type CompiledTransactionMessage,
  type CompiledTransactionMessageWithLifetime,
  type LegacyCompiledTransactionMessage,
  type V0CompiledTransactionMessage,
} from '@solana/kit';
import { passes, refuse, type Checked } from '../refusal';

/**
 * The largest transaction the network accepts: one 1,280-byte IPv6 packet
 * less its 48 bytes of headers (PACKET_DATA_SIZE in the Solana SDK).
 */
export const MAX_TRANSACTION_BYTES = 1232;

/** Canonical base64: groups of four, padding only at the end. */
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const MAX_BASE64_LENGTH = Math.ceil(MAX_TRANSACTION_BYTES / 3) * 4;

/** The high bit of a message's first byte marks a versioned message; the rest is the version. */
const VERSION_PREFIX = 0x80;

export type SupportedCompiledMessage = (
  LegacyCompiledTransactionMessage | V0CompiledTransactionMessage
) &
  CompiledTransactionMessageWithLifetime;

/** A wire transaction split into its signatures and its compiled message. */
export interface WireParts {
  readonly signatures: readonly Uint8Array[];
  readonly messageBytes: Uint8Array;
  readonly message: SupportedCompiledMessage;
}

function base64Bytes(wire: string): Uint8Array | null {
  if (wire.length === 0 || wire.length > MAX_BASE64_LENGTH || !BASE64.test(wire)) return null;
  return Uint8Array.from(getBase64Encoder().encode(wire));
}

/**
 * Legacy messages start with the header's signer count, which is below 128;
 * versioned ones with the prefix bit and their version. Only v0 is supported:
 * v1 transactions (SIMD-0385) put the message before the signatures.
 */
function isSupportedVersion(firstByte: number | undefined): boolean {
  if (firstByte === undefined) return false;
  return (firstByte & VERSION_PREFIX) === 0 || firstByte === VERSION_PREFIX;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}

function isSupportedMessage(
  message: CompiledTransactionMessage & CompiledTransactionMessageWithLifetime,
): message is SupportedCompiledMessage {
  return message.version === 'legacy' || message.version === 0;
}

/**
 * Decodes the message, and refuses it unless encoding it again gives exactly
 * the same bytes. A non-canonical encoding (a padded length, bytes left over)
 * could be read one way here and another way by the runtime.
 */
function decodeMessage(messageBytes: Uint8Array): Checked<SupportedCompiledMessage> {
  if (!isSupportedVersion(messageBytes[0])) return refuse('unsupported_version');
  const [message, end] = getCompiledTransactionMessageDecoder().read(messageBytes, 0);
  if (end !== messageBytes.length || !isSupportedMessage(message)) {
    return refuse('malformed_transaction');
  }
  const encoded = getCompiledTransactionMessageEncoder().encode(message);
  if (!sameBytes(Uint8Array.from(encoded), messageBytes)) return refuse('malformed_transaction');
  return passes(message);
}

function splitWire(bytes: Uint8Array): Checked<WireParts> {
  // A first byte with the high bit set is a v1 transaction, message first.
  if ((bytes[0] ?? 0) & VERSION_PREFIX) return refuse('unsupported_version');
  const signatureDecoder = getArrayDecoder(fixDecoderSize(getBytesDecoder(), 64), {
    size: getShortU16Decoder(),
  });
  const [signatures, offset] = signatureDecoder.read(bytes, 0);
  const messageBytes = bytes.slice(offset);
  const message = decodeMessage(messageBytes);
  if (!message.ok) return message;
  if (signatures.length !== message.value.header.numSignerAccounts) {
    return refuse('malformed_transaction');
  }
  return passes({
    signatures: signatures.map((signature) => Uint8Array.from(signature)),
    messageBytes,
    message: message.value,
  });
}

/**
 * Splits a base64 wire transaction into its signatures and its compiled
 * message, legacy or v0. Anything else (not canonical base64, over 1,232
 * bytes, a v1 transaction, a signature count that disagrees with the header)
 * is a refusal. Kit's decoders throw on truncated input; that is a refusal
 * too, never an exception.
 */
export function parseWireTransaction(wire: string): Checked<WireParts> {
  const bytes = base64Bytes(wire);
  if (bytes === null || bytes.length > MAX_TRANSACTION_BYTES) {
    return refuse('malformed_transaction');
  }
  try {
    return splitWire(bytes);
  } catch {
    // Kit's codecs throw a SolanaError on truncated or impossible input.
    return refuse('malformed_transaction');
  }
}
