import { describe, expect, it } from 'vitest';
import { readPortfolioKeys, readUpstashConfig } from '../server/env';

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

describe('readUpstashConfig', () => {
  /** Placeholders in the right shapes. Neither reaches a real database. */
  const URL_VALUE = 'https://example-db-12345.upstash.io';
  const TOKEN = 'AXexampleTokenForTests0123456789abcdefghij=';

  function read(url: string | undefined, token: string | undefined) {
    return readUpstashConfig({ UPSTASH_REDIS_REST_URL: url, UPSTASH_REDIS_REST_TOKEN: token });
  }

  it('is absent when neither is set, blank counting as unset', () => {
    expect(readUpstashConfig({})).toEqual({ state: 'absent' });
    expect(read('', '')).toEqual({ state: 'absent' });
  });

  it('reads both, with or without a trailing slash on the URL', () => {
    expect(read(URL_VALUE, TOKEN)).toEqual({ state: 'ok', url: URL_VALUE, token: TOKEN });
    expect(read(`${URL_VALUE}/`, TOKEN)).toMatchObject({ state: 'ok' });
  });

  it('reports one set without the other as invalid, saying which is missing', () => {
    expect(read(URL_VALUE, undefined)).toEqual({ state: 'invalid', url: 'ok', token: 'missing' });
    expect(read(undefined, TOKEN)).toEqual({ state: 'invalid', url: 'missing', token: 'ok' });
  });

  it.each([
    ['plain http', 'http://example-db-12345.upstash.io'],
    ['a path', `${URL_VALUE}/pipeline`],
    ['a query', `${URL_VALUE}/?_token=${TOKEN}`],
    ['credentials', 'https://user:pass@example-db-12345.upstash.io'],
    ['a stray space', ` ${URL_VALUE}`],
    ['no scheme', 'example-db-12345.upstash.io'],
  ])('reports a URL with %s as malformed', (_label, url) => {
    expect(read(url, TOKEN)).toEqual({ state: 'invalid', url: 'malformed', token: 'ok' });
  });

  it.each([
    ['a stray space', `${TOKEN} `],
    ['a line break', `${TOKEN}\n`],
    ['19 characters', 'A'.repeat(19)],
    ['a quote', `${TOKEN}"`],
  ])('reports a token with %s as malformed', (_label, token) => {
    expect(read(URL_VALUE, token)).toEqual({ state: 'invalid', url: 'ok', token: 'malformed' });
  });
});
