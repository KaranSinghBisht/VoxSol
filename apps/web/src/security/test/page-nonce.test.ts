import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNonce } from '../csp';
import { findPageNonce, NEXT_SCRIPTS, readPageNonce, type NonceCarrier } from '../page-nonce';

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

  it("reads Next.js's own scripts only", () => {
    const querySelectorAll = vi.fn(() => [hidden(NONCE)]);
    vi.stubGlobal('document', { querySelectorAll });
    expect(readPageNonce()).toBe(NONCE);
    expect(querySelectorAll).toHaveBeenCalledWith(NEXT_SCRIPTS);
  });

  // Injected markup lands in <body> and can't add a child to <head>.
  it('looks in <head>, at scripts from /_next/static/', () => {
    expect(NEXT_SCRIPTS).toBe('head > script[src^="/_next/static/"]');
  });

  it('passes over the chunks Next.js adds later without a nonce', () => {
    const later = { nonce: '', getAttribute: () => null };
    expect(findPageNonce([hidden(NONCE), later])).toBe(NONCE);
    expect(findPageNonce([later, hidden(NONCE)])).toBe(NONCE);
  });
});
