import { afterEach, describe, expect, it, vi } from 'vitest';
import { browserStorage } from '../browser-storage';

const working = { getItem: () => null, setItem: () => undefined };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('browserStorage', () => {
  it('gives the storage that was asked for', () => {
    const session = { ...working };
    vi.stubGlobal('window', { localStorage: working, sessionStorage: session });
    expect(browserStorage('localStorage')).toBe(working);
    expect(browserStorage('sessionStorage')).toBe(session);
  });

  it('gives null where storage is blocked, missing, or refuses to be read', () => {
    const refuse = () => {
      throw new DOMException('denied', 'SecurityError');
    };
    const blocked = {
      get localStorage() {
        return refuse();
      },
    };
    for (const page of [
      blocked,
      { localStorage: null },
      {},
      { localStorage: { getItem: refuse } },
    ]) {
      vi.stubGlobal('window', page);
      expect(browserStorage('localStorage')).toBeNull();
    }
  });
});
