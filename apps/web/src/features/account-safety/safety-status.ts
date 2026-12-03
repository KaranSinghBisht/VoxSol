import type {
  EmailWithMetadata,
  GoogleOAuthWithMetadata,
  LinkedAccountWithMetadata,
  User,
} from '@privy-io/react-auth';
import { mailboxKey } from './mailbox';

/**
 * The second way in, besides the account the user signed up with. It has to
 * reach a different inbox: a backup on the same Gmail account is lost along
 * with it. Once done, `method` is which of the two is the backup: the email
 * for Google-first users, Google for email-first users.
 */
export type BackupSignIn =
  | { readonly state: 'add-email' | 'add-google' }
  | { readonly state: 'done'; readonly method: 'email' | 'google' }
  | { readonly state: 'same-address'; readonly emailAddress: string };

export interface SafetyStatus {
  /** A passkey approves wallet actions (Privy MFA). */
  readonly passkey: boolean;
  /** An authenticator app can approve them when the passkey isn't at hand. */
  readonly authenticator: boolean;
  readonly backupSignIn: BackupSignIn;
  readonly done: number;
  readonly total: number;
}

/**
 * How well the account can survive a lost phone or a lost Google account.
 * Privy can't reset MFA or recover a locked account on its free plans, so
 * these three are the user's only ways back in.
 */
export function readSafetyStatus(user: Pick<User, 'linkedAccounts' | 'mfaMethods'>): SafetyStatus {
  const passkey = user.mfaMethods.includes('passkey');
  const authenticator = user.mfaMethods.includes('totp');
  const backupSignIn = readBackupSignIn(user.linkedAccounts);
  const checks = [passkey, authenticator, backupSignIn.state === 'done'];
  return {
    passkey,
    authenticator,
    backupSignIn,
    done: checks.filter(Boolean).length,
    total: checks.length,
  };
}

function readBackupSignIn(accounts: readonly LinkedAccountWithMetadata[]): BackupSignIn {
  const email = accounts.find((account): account is EmailWithMetadata => account.type === 'email');
  const google = accounts.find(
    (account): account is GoogleOAuthWithMetadata => account.type === 'google_oauth',
  );
  if (!email) return { state: 'add-email' };
  if (!google) return { state: 'add-google' };
  if (mailboxKey(email.address) === mailboxKey(google.email)) {
    return { state: 'same-address', emailAddress: email.address };
  }
  return { state: 'done', method: verifiedBefore(email, google) ? 'google' : 'email' };
}

/**
 * True when `first` was verified strictly before `second`: the account the
 * user signed up with was verified first. An unknown date counts as not
 * before, which makes the email the backup, the usual case (most users sign
 * up with Google), and one whose action, Privy's change-email screen, is
 * safe either way: it swaps the address only once the new inbox is verified.
 */
function verifiedBefore(
  first: LinkedAccountWithMetadata,
  second: LinkedAccountWithMetadata,
): boolean {
  const firstAt = first.firstVerifiedAt?.getTime();
  const secondAt = second.firstVerifiedAt?.getTime();
  return firstAt !== undefined && secondAt !== undefined && firstAt < secondAt;
}
