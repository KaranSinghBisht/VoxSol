import { describe, expect, it } from 'vitest';
import { mfaEnrolledOf } from '../mfa-enrolled';

type Method = 'passkey' | 'totp' | 'sms';
const user = (...mfaMethods: Method[]) => ({ mfaMethods });

describe('mfaEnrolledOf', () => {
  it.each([
    ['a passkey', user('passkey'), true],
    ['an authenticator app', user('totp'), true],
    ['both', user('passkey', 'totp'), true],
    ['SMS and a passkey', user('sms', 'passkey'), true],
    ['SMS only', user('sms'), false],
    ['no method', user(), false],
  ])('counts %s: %s', (_case, who, enrolled) => {
    expect(mfaEnrolledOf(who)).toBe(enrolled);
  });

  it('counts nothing for no user', () => {
    expect(mfaEnrolledOf(null)).toBe(false);
  });
});
