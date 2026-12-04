import { describe, expect, it } from 'vitest';
import { readPortfolioKeys } from '../server/env';

/** Placeholders in the right shapes. Neither is a real key. */
const HELIUS = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const JUPITER = 'jup-test-key-0123456789';

describe('readPortfolioKeys', () => {
  it('reads both keys', () => {
    expect(readPortfolioKeys({ HELIUS_API_KEY: HELIUS, JUPITER_API_KEY: JUPITER })).toEqual({
      ok: true,
      keys: { helius: HELIUS, jupiter: JUPITER },
      jupiter: 'ok',
    });
  });

  it('accepts a Helius key in capitals', () => {
    const env = { HELIUS_API_KEY: HELIUS.toUpperCase(), JUPITER_API_KEY: JUPITER };
    expect(readPortfolioKeys(env).ok).toBe(true);
  });

  it('fails without a Helius key, blank counting as missing', () => {
    expect(readPortfolioKeys({})).toEqual({ ok: false, helius: 'missing', jupiter: 'missing' });
    expect(readPortfolioKeys({ HELIUS_API_KEY: '', JUPITER_API_KEY: JUPITER })).toEqual({
      ok: false,
      helius: 'missing',
      jupiter: 'ok',
    });
  });

  it.each([
    ['a stray space', `${HELIUS} `],
    ['a whole URL', `https://mainnet.helius-rpc.com/?api-key=${HELIUS}`],
    ['a short value', 'aaaaaaaa-bbbb'],
    ['letters past f', 'gggggggg-bbbb-4ccc-8ddd-eeeeeeeeeeee'],
  ])('reports a Helius key with %s as malformed', (_label, value) => {
    const result = readPortfolioKeys({ HELIUS_API_KEY: value, JUPITER_API_KEY: JUPITER });
    expect(result).toEqual({ ok: false, helius: 'malformed', jupiter: 'ok' });
  });

  it.each([
    ['absent', {}],
    ['blank', { JUPITER_API_KEY: '' }],
  ])('reads the Helius key alone when the Jupiter key is %s, saying it is missing', (_l, env) => {
    expect(readPortfolioKeys({ HELIUS_API_KEY: HELIUS, ...env })).toEqual({
      ok: true,
      keys: { helius: HELIUS, jupiter: null },
      jupiter: 'missing',
    });
  });

  it.each([
    ['15 characters', 'a'.repeat(15)],
    ['201 characters', 'a'.repeat(201)],
    ['a space', 'jup test key 0123456789'],
    ['a line break', `${JUPITER}\n`],
    ['a slash', 'jup/test/key/0123456789'],
  ])('reads the Helius key alone when the Jupiter key has %s, saying it is malformed', (_l, v) => {
    const result = readPortfolioKeys({ HELIUS_API_KEY: HELIUS, JUPITER_API_KEY: v });
    expect(result).toEqual({
      ok: true,
      keys: { helius: HELIUS, jupiter: null },
      jupiter: 'malformed',
    });
  });

  it('accepts Jupiter keys of 16 and 200 characters', () => {
    for (const value of ['a'.repeat(16), 'a'.repeat(200), 'Ab0_.:-Ab0_.:-Ab']) {
      const result = readPortfolioKeys({ HELIUS_API_KEY: HELIUS, JUPITER_API_KEY: value });
      expect(result).toEqual({ ok: true, keys: { helius: HELIUS, jupiter: value }, jupiter: 'ok' });
    }
  });
});
