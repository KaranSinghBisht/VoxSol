import { canVerifySignatures } from '@voxsol/solana/verify';

let support: Promise<boolean> | null = null;

/**
 * Whether this browser can verify Ed25519 signatures (Chrome and Edge 137,
 * Firefox 129, Safari 17 or later), asked once per page load: every signed
 * message and transaction is verified before it is used, so without it
 * nothing is signed at all.
 */
export function signatureSupport(): Promise<boolean> {
  support ??= canVerifySignatures();
  return support;
}
