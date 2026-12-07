import { describe, expect, it } from 'vitest';
import { cronSecretState, isCronAuthorized } from '../server/cron-auth';

/** A made-up secret in the shape `openssl rand -hex 32` gives. Not a real one. */
const SECRET = 'a'.repeat(32) + '0123456789abcdef0123456789abcdef';
const ENV = { CRON_SECRET: SECRET };

function headers(authorization?: string): Headers {
  return new Headers(authorization === undefined ? {} : { authorization });
}

describe('isCronAuthorized', () => {
  it('lets in exactly "Bearer <CRON_SECRET>"', () => {
    expect(isCronAuthorized(headers(`Bearer ${SECRET}`), ENV)).toBe(true);
  });

  it('refuses a missing, wrong, partial or differently written header', () => {
    const refused = [
      undefined,
      '',
      'Bearer',
      `Bearer ${SECRET.slice(0, -1)}`,
      `Bearer ${SECRET}x`,
      `bearer ${SECRET}`,
      `Basic ${SECRET}`,
      SECRET,
      `Bearer  ${SECRET}`,
    ];
    for (const value of refused)
      expect([value, isCronAuthorized(headers(value), ENV)]).toEqual([value, false]);
  });

  it('refuses everything while no usable secret is set, even a header that matches it', () => {
    const empty = 'Bearer ';
    expect(isCronAuthorized(headers(empty), {})).toBe(false);
    expect(isCronAuthorized(headers(empty), { CRON_SECRET: '' })).toBe(false);
    expect(isCronAuthorized(headers('Bearer short'), { CRON_SECRET: 'short' })).toBe(false);
    const spaced = `${SECRET} `;
    expect(isCronAuthorized(headers(`Bearer ${spaced}`), { CRON_SECRET: spaced })).toBe(false);
  });
});

describe('cronSecretState', () => {
  it('says whether the secret is usable, never what it is', () => {
    expect(cronSecretState({})).toBe('missing');
    expect(cronSecretState({ CRON_SECRET: '' })).toBe('missing');
    expect(cronSecretState({ CRON_SECRET: 'too-short' })).toBe('malformed');
    expect(cronSecretState({ CRON_SECRET: `${SECRET}\n` })).toBe('malformed');
    expect(cronSecretState(ENV)).toBe('ok');
  });
});
