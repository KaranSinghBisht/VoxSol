import { describe, expect, it } from 'vitest';
import { signInProblemAfter } from '../sign-in-error';

describe('signInProblemAfter', () => {
  it('says the account may not be invited when the allowlist refuses it', () => {
    expect(signInProblemAfter('none', 'allowlist_rejected')).toBe('not-invited');
    expect(signInProblemAfter('failed', 'allowlist_rejected')).toBe('not-invited');
  });

  it('keeps the refusal when the visitor then closes the sheet', () => {
    expect(signInProblemAfter('not-invited', 'exited_auth_flow')).toBe('not-invited');
  });

  it('treats closing the sheet as no failure', () => {
    expect(signInProblemAfter('none', 'exited_auth_flow')).toBe('none');
    expect(signInProblemAfter('failed', 'exited_auth_flow')).toBe('none');
  });

  it('reports any other code as a failed sign-in', () => {
    expect(signInProblemAfter('none', 'unknown_auth_error')).toBe('failed');
    expect(signInProblemAfter('not-invited', 'oauth_user_denied')).toBe('failed');
  });
});
