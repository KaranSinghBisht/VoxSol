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
 * with it.
 */
export type BackupSignIn =
  | { readonly state: 'done' | 'add-email' | 'add-google' }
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
  return { state: 'done' };
}
