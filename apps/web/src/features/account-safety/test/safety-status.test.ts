import type {
  EmailWithMetadata,
  GoogleOAuthWithMetadata,
  LinkedAccountWithMetadata,
  User,
} from '@privy-io/react-auth';
import { describe, expect, it } from 'vitest';
import { mailboxKey } from '../mailbox';
import { readSafetyStatus } from '../safety-status';

const VERIFIED = { firstVerifiedAt: null, latestVerifiedAt: null };

function google(address: string): GoogleOAuthWithMetadata {
  return { type: 'google_oauth', subject: '1', email: address, name: null, ...VERIFIED };
}

function email(address: string): EmailWithMetadata {
  return { type: 'email', address, ...VERIFIED };
}

function user(
  linkedAccounts: LinkedAccountWithMetadata[],
  mfaMethods: User['mfaMethods'] = [],
): Pick<User, 'linkedAccounts' | 'mfaMethods'> {
  return { linkedAccounts, mfaMethods };
}

describe('readSafetyStatus', () => {
  it('starts a new Google user at 0 of 3, needing a backup email', () => {
    expect(readSafetyStatus(user([google('a@gmail.com')]))).toEqual({
      passkey: false,
      authenticator: false,
      backupSignIn: { state: 'add-email' },
      done: 0,
      total: 3,
    });
  });

  it('counts a passkey and an authenticator app from Privy MFA', () => {
    const status = readSafetyStatus(user([google('a@gmail.com')], ['passkey', 'totp']));
    expect(status).toMatchObject({ passkey: true, authenticator: true, done: 2 });
  });

  it('does not count SMS for either', () => {
    const status = readSafetyStatus(user([google('a@gmail.com')], ['sms']));
    expect(status).toMatchObject({ passkey: false, authenticator: false, done: 0 });
  });

  it('is complete with both MFA methods and a backup email on another inbox', () => {
    const accounts = [google('a@gmail.com'), email('backup@example.org')];
    const status = readSafetyStatus(user(accounts, ['passkey', 'totp']));
    expect(status).toMatchObject({ backupSignIn: { state: 'done' }, done: 3, total: 3 });
  });

  it('asks an email-first user to link Google', () => {
    const status = readSafetyStatus(user([email('a@outlook.com')]));
    expect(status.backupSignIn).toEqual({ state: 'add-google' });
  });

  it('makes the email the backup of a user who signed up with Google', () => {
    const accounts = [
      { ...google('a@gmail.com'), firstVerifiedAt: new Date('2026-12-01T10:00:00Z') },
      { ...email('backup@example.org'), firstVerifiedAt: new Date('2026-12-02T10:00:00Z') },
    ];
    expect(readSafetyStatus(user(accounts)).backupSignIn).toEqual({
      state: 'done',
      method: 'email',
    });
  });

  it('makes Google the backup of a user who signed up with email', () => {
    const accounts = [
      { ...google('a@gmail.com'), firstVerifiedAt: new Date('2026-12-02T10:00:00Z') },
      { ...email('first@example.org'), firstVerifiedAt: new Date('2026-12-01T10:00:00Z') },
    ];
    expect(readSafetyStatus(user(accounts)).backupSignIn).toEqual({
      state: 'done',
      method: 'google',
    });
  });

  it('falls back to the email as the backup when the dates are unknown', () => {
    const accounts = [google('a@gmail.com'), email('backup@example.org')];
    expect(readSafetyStatus(user(accounts)).backupSignIn).toEqual({
      state: 'done',
      method: 'email',
    });
  });

  it.each([
    ['the same address', 'first.last@gmail.com'],
    ['another case', 'First.Last@Gmail.com'],
    ['Gmail without dots', 'firstlast@gmail.com'],
    ['a +tag', 'first.last+wallet@gmail.com'],
    ['googlemail.com', 'first.last@googlemail.com'],
  ])('refuses a backup email on the Google inbox: %s', (_label, address) => {
    const status = readSafetyStatus(user([google('first.last@gmail.com'), email(address)]));
    expect(status.backupSignIn).toEqual({ state: 'same-address', emailAddress: address });
    expect(status.done).toBe(0);
  });
});

describe('mailboxKey', () => {
  it('keeps dots outside Gmail, where they name different inboxes', () => {
    expect(mailboxKey('a.b@voxsol.app')).not.toBe(mailboxKey('ab@voxsol.app'));
  });

  it('drops a +tag on any domain', () => {
    expect(mailboxKey('x+bank@outlook.com')).toBe(mailboxKey('X@Outlook.com'));
  });

  it('leaves something without an @ alone, apart from case and spaces', () => {
    expect(mailboxKey(' NotAnEmail ')).toBe('notanemail');
  });
});
