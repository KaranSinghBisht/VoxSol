import { describe, expect, it } from 'vitest';
import type { Address } from '@solana/kit';
import { readInChunks } from '../src/rpc/chunk';

const addresses = Array.from({ length: 15 }, (_, index) => `addr-${String(index)}` as Address);

describe('readInChunks', () => {
  it('reads ten accounts and then the rest, and keeps the oldest slot', async () => {
    const sizes: number[] = [];
    const read = (slice: readonly Address[]) => {
      sizes.push(slice.length);
      return Promise.resolve({
        slot: slice.length === 10 ? 8n : 4n,
        accounts: slice.map(() => null),
      });
    };
    const got = await readInChunks(read, addresses);
    expect(sizes).toEqual([10, 5]);
    expect(got).toEqual({ slot: 4n, accounts: Array.from({ length: 15 }, () => null) });
  });

  it('fails the whole read when one chunk fails', async () => {
    const got = await readInChunks(() => Promise.resolve(null), addresses);
    expect(got).toBeNull();
  });
});
