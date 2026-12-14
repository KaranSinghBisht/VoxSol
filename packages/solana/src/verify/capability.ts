import {
  getAddressDecoder,
  getPublicKeyFromAddress,
  signatureBytes,
  verifySignature,
} from '@solana/kit';

const fromHex = (hex: string) =>
  Uint8Array.from(hex.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16));

/**
 * RFC 8032, section 7.1, TEST 2: a public key, the one-byte message 0x72 and
 * its Ed25519 signature. Not TEST 1: WebKit, which every iPhone browser runs
 * on, gets Ed25519 wrong for an empty message only (seen 14 Dec 2026 on iOS
 * 27.2 and in WebKit 26), and nothing VoxSol verifies is ever empty.
 */
const TEST_PUBLIC_KEY = '3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c';
const TEST_MESSAGE = '72';
const TEST_SIGNATURE =
  '92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00';

/** The same signature with its first bit flipped, which must not verify. */
function tampered(signature: Uint8Array): Uint8Array {
  const copy = Uint8Array.from(signature);
  copy[0] = (copy[0] ?? 0) ^ 1;
  return copy;
}

/**
 * Whether this browser can verify Ed25519 signatures with WebCrypto, which
 * confirmSignedTransaction needs: Chrome and Edge 137 and later, Firefox 129
 * and later, Safari 17 and later, and Node 22. Without it every signed
 * transaction is refused, so call this at start-up and tell the user before
 * they try. It verifies a known signature and refuses a tampered one, so a
 * browser that claims support but gets either answer wrong also fails.
 */
export async function canVerifySignatures(): Promise<boolean> {
  try {
    const key = await getPublicKeyFromAddress(getAddressDecoder().decode(fromHex(TEST_PUBLIC_KEY)));
    const message = fromHex(TEST_MESSAGE);
    const signature = fromHex(TEST_SIGNATURE);
    if (!(await verifySignature(key, signatureBytes(signature), message))) return false;
    return !(await verifySignature(key, signatureBytes(tampered(signature)), message));
  } catch {
    // No Ed25519 in WebCrypto, or no WebCrypto at all.
    return false;
  }
}
