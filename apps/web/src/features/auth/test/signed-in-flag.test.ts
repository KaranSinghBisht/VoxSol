import { afterEach, describe, expect, it, vi } from 'vitest';
import { readSignedInFlag, rememberSignedIn } from '../signed-in-flag';

/** A Map-backed stand-in for window.localStorage. */
function memoryStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
    removeItem: (key) => {
      items.delete(key);
    },
  };
}

/** Storage that throws on every access, as Safari's private mode and blocked site data do. */
function blockedStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  const blocked = () => {
    throw new DOMException('The operation is insecure.', 'SecurityError');
  };
  return { getItem: blocked, setItem: blocked, removeItem: blocked };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('signed-in flag', () => {
  it('starts unset', () => {
    vi.stubGlobal('window', { localStorage: memoryStorage() });
    expect(readSignedInFlag()).toBe(false);
  });

  it('is set after a sign-in and cleared after a sign-out', () => {
    const storage = memoryStorage();
    vi.stubGlobal('window', { localStorage: storage });
    rememberSignedIn(true);
    expect(readSignedInFlag()).toBe(true);
    expect(storage.getItem('voxsol.signedIn')).toBe('1');
    rememberSignedIn(false);
    expect(readSignedInFlag()).toBe(false);
    expect(storage.getItem('voxsol.signedIn')).toBeNull();
  });

  it('ignores any other value under the key', () => {
    const storage = memoryStorage();
    storage.setItem('voxsol.signedIn', 'yes');
    vi.stubGlobal('window', { localStorage: storage });
    expect(readSignedInFlag()).toBe(false);
  });

  it('treats blocked storage as a first visit, and writes nothing without failing', () => {
    vi.stubGlobal('window', { localStorage: blockedStorage() });
    expect(readSignedInFlag()).toBe(false);
    expect(() => {
      rememberSignedIn(true);
    }).not.toThrow();
  });

  it('treats a page without window storage as a first visit', () => {
    vi.stubGlobal('window', {
      get localStorage(): Storage {
        throw new DOMException('Access is denied.', 'SecurityError');
      },
    });
    expect(readSignedInFlag()).toBe(false);
  });
});
