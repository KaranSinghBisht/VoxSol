import { describe, expect, it } from 'vitest';
import { signInProblemAfter, type SignInEvent } from '../sign-in-error';

const error = (code: string): SignInEvent => ({ kind: 'error', code });
const TAP: SignInEvent = { kind: 'tap' };

describe('signInProblemAfter', () => {
  it('says the account may not be invited when the allowlist refuses it', () => {
    expect(signInProblemAfter('none', error('allowlist_rejected'))).toBe('not-invited');
    expect(signInProblemAfter('failed', error('allowlist_rejected'))).toBe('not-invited');
  });

  it('reports any other code as a failed sign-in', () => {
    expect(signInProblemAfter('none', error('unknown_auth_error'))).toBe('failed');
    expect(signInProblemAfter('not-invited', error('oauth_user_denied'))).toBe('failed');
  });

  it('keeps what is shown when the visitor closes the sheet', () => {
    expect(signInProblemAfter('not-invited', error('exited_auth_flow'))).toBe('not-invited');
    expect(signInProblemAfter('failed', error('exited_auth_flow'))).toBe('failed');
  });

  it('treats closing the sheet as no failure', () => {
    expect(signInProblemAfter('none', error('exited_auth_flow'))).toBe('none');
  });

  it('clears any message on a new tap on "Sign in"', () => {
    expect(signInProblemAfter('not-invited', TAP)).toBe('none');
    expect(signInProblemAfter('failed', TAP)).toBe('none');
  });
});
