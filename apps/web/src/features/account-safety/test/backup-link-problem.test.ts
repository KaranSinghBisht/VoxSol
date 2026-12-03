import { describe, expect, it } from 'vitest';
import { backupLinkProblem, privyErrorCodeOf } from '../backup-link-problem';

describe('backupLinkProblem', () => {
  it('ignores errors when this row started no flow', () => {
    expect(backupLinkProblem('failed_to_link_account', 'email', null)).toBeNull();
  });

  it("ignores a passkey error from Privy's MFA screen while an email link runs", () => {
    expect(backupLinkProblem('failed_to_link_account', 'passkey', 'email')).toBeNull();
  });

  it('ignores an error for a different method than the one this row started', () => {
    expect(backupLinkProblem('failed_to_link_account', 'google', 'email')).toBeNull();
  });

  it('treats closing the modal as no problem', () => {
    expect(backupLinkProblem('exited_link_flow', 'email', 'email')).toBeNull();
  });

  it('says when the account belongs to another user', () => {
    expect(backupLinkProblem('linked_to_another_user', 'google', 'google')).toBe('taken');
  });

  it.each(['failed_to_link_account', 'cannot_link_more_of_type', 'unknown_error'])(
    'reports %s as a failure',
    (code) => {
      expect(backupLinkProblem(code, 'email', 'email')).toBe('failed');
    },
  );
});

describe('privyErrorCodeOf', () => {
  it('reads the code from a Privy error', () => {
    const error = Object.assign(new Error('x'), { privyErrorCode: 'exited_link_flow' });
    expect(privyErrorCodeOf(error)).toBe('exited_link_flow');
  });

  it.each([
    ['a plain error', new Error('x')],
    ['a non-string code', { privyErrorCode: 42 }],
    ['a string', 'boom'],
    ['null', null],
  ])('falls back to unknown_error for %s', (_label, error) => {
    expect(privyErrorCodeOf(error)).toBe('unknown_error');
  });
});
