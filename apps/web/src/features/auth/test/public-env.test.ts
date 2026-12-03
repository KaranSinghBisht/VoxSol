import { describe, expect, it } from 'vitest';
import { readPrivyPublicEnv } from '../public-env';

const APP_ID = 'cmx5lad1k011p0gl5c9nqdy0i';
const CLIENT_ID = 'client-WY5gMPhhJsuSoU9UtSVgGtGkMuKSzyvh2BWYzKqsx8SYz';

describe('readPrivyPublicEnv', () => {
  it('reads the app ID alone', () => {
    expect(readPrivyPublicEnv({ NEXT_PUBLIC_PRIVY_APP_ID: APP_ID })).toEqual({ appId: APP_ID });
  });

  it('reads the app ID and the client ID', () => {
    expect(
      readPrivyPublicEnv({
        NEXT_PUBLIC_PRIVY_APP_ID: APP_ID,
        NEXT_PUBLIC_PRIVY_CLIENT_ID: CLIENT_ID,
      }),
    ).toEqual({ appId: APP_ID, clientId: CLIENT_ID });
  });

  it('treats a blank client ID as unset, as .env.example leaves it', () => {
    const env = readPrivyPublicEnv({
      NEXT_PUBLIC_PRIVY_APP_ID: APP_ID,
      NEXT_PUBLIC_PRIVY_CLIENT_ID: '',
    });
    expect(env).toEqual({ appId: APP_ID });
    expect(env).not.toHaveProperty('clientId');
  });

  it('ignores unrelated variables', () => {
    const env = { NODE_ENV: 'test', NEXT_PUBLIC_PRIVY_APP_ID: APP_ID, PRIVY_APP_SECRET: 'x' };
    expect(readPrivyPublicEnv(env)).toEqual({ appId: APP_ID });
  });

  it('returns null without an app ID', () => {
    expect(readPrivyPublicEnv({})).toBeNull();
    expect(readPrivyPublicEnv({ NEXT_PUBLIC_PRIVY_APP_ID: '' })).toBeNull();
  });

  it.each([
    ['uppercase letters', 'CMX5LAD1K011P0GL5C9NQDY0I'],
    ['24 characters', 'a'.repeat(24)],
    ['26 characters', 'a'.repeat(26)],
    ['a space', `${APP_ID} `],
    ['a dash', 'cmx5lad1k-011p0gl5c9nqdy0i'],
    ['a URL', 'https://auth.privy.io/x'],
    ['a path segment', '../../cmx5lad1k011p0gl5c9n'],
  ])('rejects an app ID with %s', (_label, appId) => {
    expect(readPrivyPublicEnv({ NEXT_PUBLIC_PRIVY_APP_ID: appId })).toBeNull();
  });

  it('accepts exactly 25 lowercase letters and digits, the length PrivyProvider requires', () => {
    expect(readPrivyPublicEnv({ NEXT_PUBLIC_PRIVY_APP_ID: 'a'.repeat(25) })).not.toBeNull();
    expect(readPrivyPublicEnv({ NEXT_PUBLIC_PRIVY_APP_ID: '0'.repeat(25) })).not.toBeNull();
  });

  it.each([
    ['no client- prefix', 'WY5gMPhhJsuSoU9UtSVgGtGkMuKSzyvh2BWYzKqsx8SYz'],
    ['too few characters', 'client-abc'],
    ['a symbol', 'client-WY5gMPhhJsuSoU9U$tSVgGtGk'],
    ['a space', `${CLIENT_ID} `],
  ])('fails closed on a client ID with %s', (_label, clientId) => {
    expect(
      readPrivyPublicEnv({
        NEXT_PUBLIC_PRIVY_APP_ID: APP_ID,
        NEXT_PUBLIC_PRIVY_CLIENT_ID: clientId,
      }),
    ).toBeNull();
  });
});
