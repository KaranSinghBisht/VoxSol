import { describe, expect, it } from 'vitest';
import { ActivityQuery, MAX_CURSOR_LENGTH } from '../../contract';
import { decodeCursor, encodeCursor, FIRST_PAGE, isFinished, type ListingCursor } from '../cursor';
import { sigOf } from './fixtures';

const MIDWAY: ListingCursor = {
  ledger: { createdAt: '2026-12-08T10:00:00.123Z', id: '0b6c4c1e-8a59-4a8e-9e43-7d1b2f0c9a11' },
  chain: { wallet: { after: sigOf('w') }, USDC: 'end', USDT: 'start' },
};

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

describe('the listing cursor', () => {
  it('goes to the browser and back unchanged, within the query’s limits', () => {
    for (const cursor of [FIRST_PAGE, MIDWAY, { ledger: 'end', chain: 'unavailable' } as const]) {
      const text = encodeCursor(cursor);
      expect(decodeCursor(text)).toEqual(cursor);
      expect(ActivityQuery.safeParse({ cursor: text }).success).toBe(true);
      expect(text.length).toBeLessThan(MAX_CURSOR_LENGTH);
    }
  });

  it('names positions only, never an address', () => {
    const json = Buffer.from(encodeCursor(MIDWAY), 'base64url').toString('utf8');
    expect(Object.keys(JSON.parse(json) as object).sort()).toEqual(['chain', 'ledger', 'v']);
    // An address put into it, anywhere, makes it no cursor at all.
    const withAddress = { v: 1, ...MIDWAY, wallet: sigOf('x').slice(0, 44) };
    expect(decodeCursor(encode(withAddress))).toBeNull();
    const chainWithAddress = {
      v: 1,
      ledger: 'start',
      chain: { wallet: 'start', USDC: 'end', USDT: 'end', account: 'x' },
    };
    expect(decodeCursor(encode(chainWithAddress))).toBeNull();
  });

  it('refuses anything not in its shape', () => {
    for (const text of [
      'not base64 json',
      encode({ v: 2, ...MIDWAY }),
      encode({ v: 1, ledger: 'start' }),
      encode({ v: 1, ledger: { createdAt: 'yesterday', id: 'x' }, chain: 'cut' }),
      encode({
        v: 1,
        ledger: 'start',
        chain: { wallet: { after: 'not-a-signature' }, USDC: 'end', USDT: 'end' },
      }),
      'A'.repeat(MAX_CURSOR_LENGTH + 1),
    ]) {
      expect(decodeCursor(text)).toBeNull();
    }
  });

  it('is finished only when every source it still reads is', () => {
    expect(isFinished(FIRST_PAGE)).toBe(false);
    expect(isFinished({ ledger: 'end', chain: 'cut' })).toBe(true);
    expect(isFinished({ ledger: 'end', chain: { wallet: 'end', USDC: 'end', USDT: 'end' } })).toBe(
      true,
    );
    expect(
      isFinished({ ledger: 'end', chain: { wallet: 'end', USDC: 'end', USDT: 'start' } }),
    ).toBe(false);
    expect(isFinished({ ...MIDWAY, chain: 'unavailable' })).toBe(false);
  });
});
