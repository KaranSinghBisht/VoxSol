import {
  getBase58Decoder,
  getBase58Encoder,
  isAddress,
  isSignature,
  type Signature,
} from '@solana/kit';
import { isBookName, isDocumentVersion, isIsoTime, isPrivyUserId } from '@voxsol/solana/message';
import * as z from 'zod';

/**
 * The fields of a signed message as they cross the API, shared by the
 * browser and the server (features/onboarding/contract.ts,
 * features/contacts/contract.ts). Each applies the same rule the message
 * builder does (@voxsol/solana/message), so whatever passes here builds the
 * same bytes on both sides. Addresses and signatures are base58 strings.
 */

/** A Solana address: base58 that decodes to exactly 32 bytes (Kit's isAddress, as isSolanaAddress). */
export const Base58Address = z
  .string()
  .max(44)
  .refine((value) => isAddress(value));

/** An Ed25519 signature: base58 that decodes to exactly 64 bytes. */
export const Base58Signature = z
  .string()
  .max(88)
  .refine((value) => isSignature(value));

/** A time as Date.prototype.toISOString writes it, UTC with milliseconds. */
export const IsoTime = z.string().max(24).refine(isIsoTime);

/** A Privy user ID (its DID): did:privy: and then letters and digits. */
export const PrivyUserId = z.string().max(80).refine(isPrivyUserId);

/** A document version such as 2026-12-02. */
export const DocumentVersion = z.string().max(32).refine(isDocumentVersion);

/**
 * A contact name as an address book change carries it: one line, nothing
 * well-formed (isBookName, the book format's frozen rule: no control
 * character, no line separator, no lone surrogate, no U+FFFD, 1 to 128 code
 * units). Adding a name also needs today's contact-name rule,
 * which bookAfterChange applies.
 */
export const BookName = z.string().max(128).refine(isBookName);

/** The 64 signature bytes a base58 signature stands for. */
export function signatureBytesOf(base58: string): Uint8Array {
  return Uint8Array.from(getBase58Encoder().encode(base58));
}

/** A signature as the API carries it. Callers pass the 64 bytes a signer returned and verified. */
export function base58Of(signature: Uint8Array): Signature {
  return getBase58Decoder().decode(signature) as Signature;
}
