import { describe, expect, it } from 'vitest';
import { showsSignedOutContent } from '../signed-out-content';

describe('showsSignedOutContent', () => {
  it('shows on a first visit, before Privy loads', () => {
    expect(
      showsSignedOutContent({ signedInBefore: false, requested: false, privySignedIn: null }),
    ).toBe(true);
  });

  it('keeps showing while Privy loads after "Sign in"', () => {
    expect(
      showsSignedOutContent({ signedInBefore: false, requested: true, privySignedIn: null }),
    ).toBe(true);
  });

  it('waits while it is unknown whether this device signed in, as on the server', () => {
    expect(
      showsSignedOutContent({ signedInBefore: null, requested: false, privySignedIn: null }),
    ).toBe(false);
  });

  it('stays hidden while Privy starts for a device that signed in before', () => {
    expect(
      showsSignedOutContent({ signedInBefore: true, requested: false, privySignedIn: null }),
    ).toBe(false);
  });

  it("follows Privy's answer once it has one", () => {
    expect(
      showsSignedOutContent({ signedInBefore: false, requested: true, privySignedIn: true }),
    ).toBe(false);
    expect(
      showsSignedOutContent({ signedInBefore: true, requested: false, privySignedIn: false }),
    ).toBe(true);
  });
});
