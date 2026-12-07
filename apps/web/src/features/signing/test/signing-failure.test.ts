import { describe, expect, it } from 'vitest';
import en from '../../../../messages/en.json';
import hi from '../../../../messages/hi.json';
import { SIGNING_FAILURES, signingFailureOf } from '../signing-failure';

/** An error shaped like Privy 3.52.1's: a message and a `type`. */
const privyError = (type: string, message = 'whatever Privy says') =>
  Object.assign(new Error(message), { type });

describe('signingFailureOf', () => {
  it.each([
    ['missing_or_invalid_mfa', 'mfa_failed'],
    ['mfa_verification_max_attempts_reached', 'mfa_failed'],
    ['mfa_timeout', 'mfa_failed'],
  ])('reads Privy type %s as %s', (type, failure) => {
    expect(signingFailureOf(privyError(type))).toBe(failure);
  });

  it('reads the closed MFA prompt as cancelled, by Privy’s fixed message', () => {
    expect(signingFailureOf(privyError('client_error', 'MFA canceled'))).toBe('cancelled');
    expect(signingFailureOf(privyError('client_error', 'Request timed out'))).toBe(
      'wallet_unavailable',
    );
  });

  it('reads a dismissed passkey prompt as cancelled', () => {
    expect(
      signingFailureOf(new DOMException('The request is not allowed.', 'NotAllowedError')),
    ).toBe('cancelled');
  });

  it.each([
    ['a plain error', new Error('Wallet is not a Privy wallet')],
    ['a string', 'boom'],
    ['nothing', undefined],
    ['an API error', privyError('api_error')],
  ])('reads %s as wallet_unavailable', (_case, error) => {
    expect(signingFailureOf(error)).toBe('wallet_unavailable');
  });
});

describe('the SigningFailure messages', () => {
  it('has a sentence for exactly the fixed failures, in both languages', () => {
    expect(Object.keys(en.SigningFailure).sort()).toEqual([...SIGNING_FAILURES].sort());
    expect(Object.keys(hi.SigningFailure).sort()).toEqual([...SIGNING_FAILURES].sort());
    expect(
      JSON.stringify([en.SigningFailure, hi.SigningFailure, en.Signing, hi.Signing]),
    ).not.toContain(String.fromCodePoint(0x2014));
  });
});
