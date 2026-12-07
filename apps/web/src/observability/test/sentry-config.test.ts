import { describe, expect, it } from 'vitest';
import {
  BROWSER_PLACEHOLDER_DSN,
  envelopeEndpoint,
  readSentryConfig,
  securityEndpoint,
} from '../sentry-config';
import { TEST_DSN } from './sentry-helpers';

const COMMIT = 'a'.repeat(40);

describe('readSentryConfig', () => {
  it('reads nothing without a DSN, or with a blank one', () => {
    expect(readSentryConfig({})).toBeNull();
    expect(readSentryConfig({ SENTRY_DSN: '' })).toBeNull();
    expect(readSentryConfig({ SENTRY_DSN: '  ' })).toBeNull();
  });

  it("splits a Sentry cloud DSN into its parts, tagged with Vercel's environment and commit", () => {
    const config = readSentryConfig({
      SENTRY_DSN: TEST_DSN,
      VERCEL_ENV: 'production',
      VERCEL_GIT_COMMIT_SHA: COMMIT,
    });
    expect(config).toEqual({
      dsn: TEST_DSN,
      publicKey: '0123456789abcdef0123456789abcdef',
      host: 'o123456.ingest.us.sentry.io',
      projectId: '4507000000000001',
      environment: 'production',
      release: COMMIT,
    });
  });

  it('accepts an ingest host without a region', () => {
    const dsn = 'https://0123456789abcdef0123456789abcdef@o1.ingest.sentry.io/2';
    expect(readSentryConfig({ SENTRY_DSN: dsn })?.host).toBe('o1.ingest.sentry.io');
  });

  it('calls a run outside Vercel "local" and leaves out a malformed commit', () => {
    const config = readSentryConfig({
      SENTRY_DSN: TEST_DSN,
      VERCEL_GIT_COMMIT_SHA: 'main',
    });
    expect(config?.environment).toBe('local');
    expect(config).not.toHaveProperty('release');
  });

  it.each([
    ['plain http', TEST_DSN.replace('https:', 'http:')],
    [
      'a host outside Sentry',
      'https://0123456789abcdef0123456789abcdef@o1.ingest.sentry.io.evil.test/2',
    ],
    ['a self-hosted Sentry', 'https://0123456789abcdef0123456789abcdef@sentry.example.com/2'],
    [
      'a secret key as well',
      'https://0123456789abcdef0123456789abcdef:secret@o1.ingest.sentry.io/2',
    ],
    ['a path after the project', `${TEST_DSN}/extra`],
    ['a short key', 'https://0123@o1.ingest.sentry.io/2'],
  ])('refuses %s', (_, dsn) => {
    expect(readSentryConfig({ SENTRY_DSN: dsn })).toBeNull();
  });
});

describe('the endpoints', () => {
  const config = readSentryConfig({ SENTRY_DSN: TEST_DSN, VERCEL_ENV: 'preview' });
  if (config === null) throw new Error('the test DSN must parse');

  it("posts envelopes to the DSN's project", () => {
    expect(envelopeEndpoint(config)).toBe(
      'https://o123456.ingest.us.sentry.io/api/4507000000000001/envelope/',
    );
  });

  it('posts violation reports to its security endpoint, with the public key and environment', () => {
    expect(securityEndpoint(config)).toBe(
      'https://o123456.ingest.us.sentry.io/api/4507000000000001/security/?sentry_key=0123456789abcdef0123456789abcdef&sentry_environment=preview',
    );
  });

  it('gives the browser a placeholder that is not the DSN and points nowhere real', () => {
    expect(BROWSER_PLACEHOLDER_DSN).not.toBe(config.dsn);
    expect(new URL(BROWSER_PLACEHOLDER_DSN).hostname.endsWith('.invalid')).toBe(true);
    expect(readSentryConfig({ SENTRY_DSN: BROWSER_PLACEHOLDER_DSN })).toBeNull();
  });

  it('ignores the old public variable name', () => {
    expect(readSentryConfig({ NEXT_PUBLIC_SENTRY_DSN: TEST_DSN })).toBeNull();
  });
});
