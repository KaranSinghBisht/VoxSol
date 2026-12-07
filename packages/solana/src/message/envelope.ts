import {
  getOffchainMessageV1Decoder,
  getOffchainMessageV1Encoder,
  type Address,
} from '@solana/kit';

/**
 * Solana's off-chain message format, version 1 (sRFC 3,
 * https://github.com/solana-foundation/SRFCs/discussions/3), through Kit
 * 8.6's own codec:
 *
 *   0xff "solana offchain"   16 bytes, the signing domain
 *   0x01                     the version
 *   0x01                     how many signers: one
 *   <32 bytes>               the signer's public key
 *   <UTF-8 text>             the content, to the end
 *
 * The leading 0xff is what makes this safe to sign: no Solana transaction
 * message can start with it (legacy messages start with their signer count,
 * v0 with 0x80), so a signature over these bytes can never authorize a
 * transaction. Version 1 is the one Kit's own verifier helpers and the
 * Wallet Standard's signOffchainMessage feature use; it has no length field
 * and no application domain, so the text says what it is for.
 */

/** No message VoxSol builds comes near this; anything longer is refused before decoding. */
export const MAX_MESSAGE_BYTES = 2048;

/** The envelope's bytes: what the wallet signs. */
export function wrapText(signer: Address, text: string): Uint8Array {
  const encoded = getOffchainMessageV1Encoder().encode({
    version: 1,
    requiredSignatories: [{ address: signer }],
    content: text,
  });
  return Uint8Array.from(encoded);
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}

/**
 * The signer and text of a version 1 envelope with exactly one signer, or
 * null. The decoded message must encode back to the same bytes, so no
 * second spelling of a message (invalid UTF-8 the decoder repairs, a NUL it
 * drops) can stand in for the one that was built.
 */
export function unwrapText(bytes: Uint8Array): { signer: Address; text: string } | null {
  if (bytes.length > MAX_MESSAGE_BYTES) return null;
  let decoded;
  try {
    decoded = getOffchainMessageV1Decoder().decode(bytes);
  } catch {
    // Not a version 1 off-chain message: another version, no signer, bad bytes.
    return null;
  }
  const [signatory, ...others] = decoded.requiredSignatories;
  if (signatory === undefined || others.length > 0) return null;
  const { address } = signatory;
  if (!sameBytes(wrapText(address, decoded.content), bytes)) return null;
  return { signer: address, text: decoded.content };
}
