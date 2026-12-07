import 'server-only';
import type { Address } from '@solana/kit';
import {
  buildSignedMessage,
  verifySignedMessage,
  type SignedMessage,
} from '@voxsol/solana/message';
import { signatureBytesOf } from '@/features/signing/wire-fields';

/**
 * How old a signed message's own time (`signedAt`) may be when it arrives,
 * by the server's clock: 5 minutes. The browser stamps the time before the
 * passkey or authenticator prompt opens, so this covers a user who takes a
 * while on that prompt (Privy's own MFA window is 2 minutes) and a slow
 * network, with room to spare. It bounds how long a signed message that was
 * never sent stays usable; a replay of one that was is refused by other
 * means (a change number is used once, a first-use statement only repeats).
 */
export const SIGNED_AT_MAX_AGE_MS = 5 * 60 * 1000;

/**
 * How far ahead of the server's clock `signedAt` may be: 2 minutes, for a
 * device whose clock runs a little fast. A device further off is told to
 * check its clock (the `stale_signature` answer).
 */
export const SIGNED_AT_MAX_AHEAD_MS = 2 * 60 * 1000;

/** Whether a signed time is recent: at most 5 minutes old and 2 minutes ahead of `now`. */
export function isRecentlySigned(signedAt: string, now: number): boolean {
  const at = Date.parse(signedAt);
  if (Number.isNaN(at)) return false;
  return at >= now - SIGNED_AT_MAX_AGE_MS && at <= now + SIGNED_AT_MAX_AHEAD_MS;
}

/**
 * Whether `signature` (base58) is `wallet`'s Ed25519 signature over the
 * exact bytes `message` stands for. The bytes are rebuilt here from the
 * fields with @voxsol/solana/message, never taken from the request, and the
 * message must be of its own kind for `wallet`, which the caller takes from
 * its own records or has just bound to the user.
 */
export async function isSignedBy(
  message: SignedMessage,
  signature: string,
  wallet: Address,
): Promise<boolean> {
  const built = buildSignedMessage(message);
  if (!built.ok) return false;
  const expected = { kind: message.kind, wallet };
  const verified = await verifySignedMessage(built.value, signatureBytesOf(signature), expected);
  return verified.ok;
}
