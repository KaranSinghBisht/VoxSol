import { afterEach, describe, expect, it, vi } from 'vitest';
import ConnectRoute from '@/app/[locale]/connect/page';

/** A Privy app ID in the accepted shape, so only the switch can turn the page away. */
const PRIVY_APP_ID = 'smoketest0000000000000000';

/** What the page threw: Next.js's not-found carries a digest naming 404; anything else is not it. */
async function rendered(): Promise<string> {
  const props = {
    params: Promise.resolve({ locale: 'en' }),
    searchParams: Promise.resolve({}),
  } as unknown as Parameters<typeof ConnectRoute>[0];
  try {
    await ConnectRoute(props);
    return 'rendered';
  } catch (error) {
    const digest = (error as { digest?: unknown }).digest;
    return typeof digest === 'string' && digest.endsWith(';404') ? 'not_found' : 'other';
  }
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('the consent page', () => {
  it.each(['', '0', 'true', ' 1', 'yes'])(
    'is the ordinary not-found page while MCP_ENABLED is %j',
    async (value) => {
      vi.stubEnv('NEXT_PUBLIC_PRIVY_APP_ID', PRIVY_APP_ID);
      vi.stubEnv('MCP_ENABLED', value);
      expect(await rendered()).toBe('not_found');
    },
  );

  it('goes past the switch when MCP_ENABLED is exactly 1', async () => {
    vi.stubEnv('NEXT_PUBLIC_PRIVY_APP_ID', PRIVY_APP_ID);
    vi.stubEnv('MCP_ENABLED', '1');
    // Outside Next.js the page's translations can't load, so it stops later, and not as a 404.
    expect(await rendered()).not.toBe('not_found');
  });
});
