import type { User } from '@privy-io/react-auth';
import { mfaEnrolledOf } from '@/features/signing/mfa-enrolled';

/** Whether the private-key row may open Privy's export. */
export type KeyExportOffer = 'ready' | 'needs-mfa' | 'no-wallet';

/**
 * The button exists only for the embedded Solana wallet this browser already
 * holds, and only after a passkey or authenticator app is enrolled. SMS does
 * not count: `mfaEnrolledOf` is the same test the signer uses.
 */
export function keyExportOffer(
  address: string | null,
  user: Pick<User, 'mfaMethods'> | null,
): KeyExportOffer {
  if (address === null || address === '') return 'no-wallet';
  if (!mfaEnrolledOf(user)) return 'needs-mfa';
  return 'ready';
}
