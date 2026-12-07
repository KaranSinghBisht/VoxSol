import {
  getAddressDecoder,
  getPublicKeyFromAddress,
  signatureBytes,
  verifySignature,
} from '@solana/kit';

const fromHex = (hex: string) =>
  Uint8Array.from(hex.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16));

/** RFC 8032, section 7.1, TEST 1: a public key, the empty message and its Ed25519 signature. */
const TEST_PUBLIC_KEY = 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a';
const TEST_SIGNATURE =
  'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b';

/**
 * Whether this browser can verify Ed25519 signatures with WebCrypto, which
 * confirmSignedTransaction needs: Chrome and Edge 137 and later, Firefox 129
 * and later, Safari 17 and later, and Node 22. Without it every signed
 * transaction is refused, so call this at start-up and tell the user before
 * they try. It verifies a known signature, so a browser that claims support
 * but gets the answer wrong also fails.
 */
export async function canVerifySignatures(): Promise<boolean> {
  try {
    const key = await getPublicKeyFromAddress(getAddressDecoder().decode(fromHex(TEST_PUBLIC_KEY)));
    return await verifySignature(key, signatureBytes(fromHex(TEST_SIGNATURE)), new Uint8Array());
  } catch {
    // No Ed25519 in WebCrypto, or no WebCrypto at all.
    return false;
  }
}
