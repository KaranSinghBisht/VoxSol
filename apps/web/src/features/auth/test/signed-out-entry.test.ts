import { describe, expect, it } from 'vitest';
import { signedOutEntry } from '../signed-out-entry';

describe('signedOutEntry', () => {
  it('hides sign-in in a blocked region, even inside an in-app browser', () => {
    expect(signedOutEntry(false, 'android', false)).toEqual({ show: 'region' });
    expect(signedOutEntry(false, 'none', true)).toEqual({ show: 'region' });
  });

  it('shows the in-app way out until the visitor continues, then the button', () => {
    expect(signedOutEntry(true, 'ios', false)).toEqual({ show: 'in-app', kind: 'ios' });
    expect(signedOutEntry(true, 'android', true)).toEqual({ show: 'sign-in' });
    expect(signedOutEntry(true, 'none', false)).toEqual({ show: 'sign-in' });
  });
});
