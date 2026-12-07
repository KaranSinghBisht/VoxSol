import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNonce } from '../csp';
import { findPageNonce, readPageNonce, type NonceCarrier } from '../page-nonce';

const NONCE = 'q2dVb3hTb2xOb25jZTEyMw==';

/** A loaded page's script: the attribute's value hidden, the property kept. */
function hidden(nonce: string): NonceCarrier {
  return { nonce, getAttribute: (name) => (name === 'nonce' ? '' : null) };
}

/** A script in Safari before 15.4: no nonce property, the attribute still readable. */
function attributeOnly(nonce: string): NonceCarrier {
  return { getAttribute: (name) => (name === 'nonce' ? nonce : null) };
}

describe('findPageNonce', () => {
  it('reads the nonce a browser keeps in the property after hiding the attribute', () => {
    expect(findPageNonce([hidden(NONCE)])).toBe(NONCE);
  });

  it('reads the attribute where the property does not exist', () => {
    expect(findPageNonce([attributeOnly(NONCE)])).toBe(NONCE);
  });

  it('skips scripts whose nonce is empty or not shaped like ours', () => {
    const scripts = [hidden(''), attributeOnly('not-a-nonce'), hidden(NONCE)];
    expect(findPageNonce(scripts)).toBe(NONCE);
  });

  it('accepts what createNonce makes', () => {
    const nonce = createNonce();
    expect(findPageNonce([hidden(nonce)])).toBe(nonce);
  });

  it('finds nothing on a page without one', () => {
    expect(findPageNonce([])).toBeUndefined();
    expect(findPageNonce([hidden(''), attributeOnly('')])).toBeUndefined();
  });
});

describe('readPageNonce', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads nothing outside a browser', () => {
    expect(readPageNonce()).toBeUndefined();
  });

  it("reads the open page's scripts that carry a nonce", () => {
    const querySelectorAll = vi.fn(() => [hidden(NONCE)]);
    vi.stubGlobal('document', { querySelectorAll });
    expect(readPageNonce()).toBe(NONCE);
    expect(querySelectorAll).toHaveBeenCalledWith('script[nonce]');
  });
});
