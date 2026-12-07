import { describe, expect, it } from 'vitest';
import { localBookMemory, rememberNewest } from '../book-memory';
import { addressOf } from './helpers';

const WALLET = addressOf(1);
const OTHER = addressOf(2);
const HASH = 'a'.repeat(64);

function fakeStorage() {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      items.set(key, value);
    },
  };
}

describe('localBookMemory', () => {
  it('keeps each wallet’s newest change under its own key', () => {
    const storage = fakeStorage();
    const memory = localBookMemory(storage);
    memory.write(WALLET, { change: 3, bookAfter: HASH });
    expect(memory.read(WALLET)).toEqual({ change: 3, bookAfter: HASH });
    expect(memory.read(OTHER)).toBeNull();
    expect([...storage.items.keys()]).toEqual([`voxsol:address-book:${WALLET}`]);
  });

  it('treats a value that doesn’t read back as nothing seen', () => {
    const storage = fakeStorage();
    const memory = localBookMemory(storage);
    for (const value of ['not json', '{"change":0,"bookAfter":"x"}', '{"change":"3"}']) {
      storage.items.set(`voxsol:address-book:${WALLET}`, value);
      expect(memory.read(WALLET)).toBeNull();
    }
  });

  it('leaves the memory as it was when storage refuses a write', () => {
    const memory = localBookMemory({
      getItem: () => null,
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
    });
    expect(() => {
      memory.write(WALLET, { change: 1, bookAfter: HASH });
    }).not.toThrow();
  });
});

describe('rememberNewest', () => {
  it('never lowers the number remembered', () => {
    const memory = localBookMemory(fakeStorage());
    rememberNewest(memory, WALLET, { change: 5, bookAfter: HASH });
    rememberNewest(memory, WALLET, { change: 4, bookAfter: 'b'.repeat(64) });
    expect(memory.read(WALLET)).toEqual({ change: 5, bookAfter: HASH });
    rememberNewest(memory, WALLET, { change: 6, bookAfter: 'c'.repeat(64) });
    expect(memory.read(WALLET)?.change).toBe(6);
  });
});
