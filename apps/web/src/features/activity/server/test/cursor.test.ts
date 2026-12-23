import { describe, expect, it } from 'vitest';
import { ActivityQuery, MAX_CURSOR_LENGTH } from '../../contract';
import {
  decodeCursor,
  eachSource,
  encodeCursor,
  FIRST_PAGE,
  isFinished,
  type ChainPosition,
  type ListingCursor,
} from '../cursor';
import { lists, sigOf } from './fixtures';

const MIDWAY: ListingCursor = {
  ledger: { createdAt: '2026-12-08T10:00:00.123Z', id: '0b6c4c1e-8a59-4a8e-9e43-7d1b2f0c9a11' },
  chain: lists<ChainPosition>({ wallet: { after: sigOf('w') }, USDT: 'start' }, 'end'),
  allowances: [1, 0],
};
/** The longest a cursor gets: midway in every list, with every allowance the server looks at. */
const LONGEST: ListingCursor = {
  ledger: MIDWAY.ledger,
  chain: eachSource((source) => ({ after: sigOf(source) })),
  allowances: Array.from({ length: 20 }, (_, i) => 255 - i),
};
const ENDED = eachSource((): ChainPosition => 'end');

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

describe('the listing cursor', () => {
  it('goes to the browser and back unchanged, within the query’s limits', () => {
    const unread: ListingCursor = { ledger: 'end', chain: 'unavailable', allowances: null };
    for (const cursor of [FIRST_PAGE, MIDWAY, LONGEST, unread]) {
      const text = encodeCursor(cursor);
      expect(decodeCursor(text)).toEqual(cursor);
      expect(ActivityQuery.safeParse({ cursor: text }).success).toBe(true);
      expect(text.length).toBeLessThan(MAX_CURSOR_LENGTH);
    }
  });

  it('names positions only, never an address', () => {
    const json = Buffer.from(encodeCursor(MIDWAY), 'base64url').toString('utf8');
    expect(Object.keys(JSON.parse(json) as object).sort()).toEqual([
      'allowances',
      'chain',
      'ledger',
      'v',
    ]);
    // An address put into it, anywhere, makes it no cursor at all.
    const withAddress = { v: 1, ...MIDWAY, wallet: sigOf('x').slice(0, 44) };
    expect(decodeCursor(encode(withAddress))).toBeNull();
    const chainWithAddress = {
      v: 1,
      ledger: 'start',
      chain: { wallet: 'start', USDC: 'end', USDT: 'end', account: 'x' },
    };
    expect(decodeCursor(encode(chainWithAddress))).toBeNull();
    expect(decodeCursor(encode({ v: 1, ...MIDWAY, allowances: [sigOf('x')] }))).toBeNull();
  });

  it('reads a cursor from before the AI allowance as a listing without one', () => {
    // A page still open while the site is updated hands one back. This server never
    // handed it out, so the route answers "expired" and the list starts again.
    const older = { wallet: { after: sigOf('w') }, USDC: 'end', USDT: 'start' };
    expect(decodeCursor(encode({ v: 1, ledger: 'end', chain: older }))).toEqual({
      ledger: 'end',
      chain: lists<ChainPosition>({ wallet: { after: sigOf('w') }, USDT: 'start' }, 'end'),
      allowances: [],
    });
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
      encode({ v: 1, ...MIDWAY, allowances: [256] }),
      encode({ v: 1, ...MIDWAY, allowances: Array.from({ length: 21 }, (_, i) => i) }),
      'A'.repeat(MAX_CURSOR_LENGTH + 1),
    ]) {
      expect(decodeCursor(text)).toBeNull();
    }
  });

  it('refuses one past the longest it can be, however well it reads', () => {
    // Spaces after the JSON change nothing but its length.
    const padded = (length: number) => {
      const json = JSON.stringify({ v: 1, ...MIDWAY });
      return Buffer.from(json.padEnd(Math.floor((length * 3) / 4))).toString('base64url');
    };
    expect(padded(MAX_CURSOR_LENGTH)).toHaveLength(MAX_CURSOR_LENGTH);
    expect(decodeCursor(padded(MAX_CURSOR_LENGTH))).toEqual(MIDWAY);
    expect(decodeCursor(padded(MAX_CURSOR_LENGTH + 4))).toBeNull();
  });

  it('is finished only when every source it still reads is', () => {
    expect(isFinished(FIRST_PAGE)).toBe(false);
    expect(isFinished({ ledger: 'end', chain: 'cut', allowances: [] })).toBe(true);
    expect(isFinished({ ledger: 'end', chain: ENDED, allowances: [] })).toBe(true);
    for (const source of ['USDT', 'allowance3'] as const) {
      const chain = { ...ENDED, [source]: 'start' as const };
      expect(isFinished({ ledger: 'end', chain, allowances: [2, 1, 0] })).toBe(false);
    }
    expect(isFinished({ ...MIDWAY, chain: 'unavailable' })).toBe(false);
  });
});
