// The page Claude sends a browser to, as it arrives: the request is in the
// link's fragment, outlives a sign-in and a reload, and is gone once decided.
// The real page and routes and a real Postgres (testing/whole-app.tsx).

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLAUDE, locationOf, pkce } from '@/features/mcp/server/test/support';
import type { Page } from '@/testing/open-page';
import { opened, signsIn } from '@/testing/privy-session';
import type { HeldVisit } from '@/testing/served-page';
import { ORIGIN } from '@/testing/site';
import { deploy, member, type Deployment, type HeldApp, type Member } from '@/testing/whole-app';

const held = vi.hoisted((): HeldApp => ({ privy: null, db: null }));
const visitor = vi.hoisted((): HeldVisit => ({ visit: {} }));
vi.mock('next/headers', async () => (await import('@/testing/served-page')).nextHeaders(visitor));
vi.mock('next/root-params', async () =>
  (await import('@/testing/served-page')).nextRootParams(visitor),
);
vi.mock('@privy-io/react-auth', async () =>
  (await import('@/testing/privy-session')).privyReact(held),
);
vi.mock('@privy-io/react-auth/solana', async () =>
  (await import('@/testing/privy-session')).privySolana(held),
);
vi.mock('@privy-io/react-auth/ui', async () =>
  (await import('@/testing/privy-session')).privyUi(held),
);
vi.mock('@voxsol/db', async (actual) => ({
  ...(await actual<object>()),
  createDb: () => held.db,
}));
vi.mock('@voxsol/solana/jupiter', async (actual) =>
  (await import('@/testing/on-server')).onServer(await actual()),
);

let deployment: Deployment;
let person: Member;
/** What this tab keeps until it is closed. */
let tab: Map<string, string>;
beforeAll(async () => {
  deployment = await deploy(held);
});
afterAll(() => deployment.database.stop());
beforeEach(async () => {
  person = await member(held, deployment);
  tab = new Map();
});

const TITLE = 'Connect Claude to VoxSol?';
const NO_REQUEST = 'There is no connection request on this page. Start connecting from Claude.';

/** Where VoxSol sends the browser Claude sent it. */
async function linkFromClaude(fields: Readonly<Record<string, string>> = {}): Promise<URL> {
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: CLAUDE.clientId,
    redirect_uri: CLAUDE.redirectUri,
    code_challenge: pkce().challenge,
    code_challenge_method: 'S256',
    resource: `${ORIGIN}/mcp`,
    scope: 'read propose',
    state: 'claude-state-1',
    ...fields,
  });
  return locationOf(await fetch(`/oauth/authorize?${query.toString()}`));
}

interface Landed {
  readonly page: Page;
  /** What the address bar shows now. */
  readonly bar: () => string;
  /** Where the page has sent the browser, or null while it stays. */
  readonly left: () => string | null;
}

/** The browser opens a link to the page. Its code starts afresh, as on any new page. */
async function lands(link: string): Promise<Landed> {
  const url = new URL(link, ORIGIN);
  let bar = url.href;
  let left: string | null = null;
  const sessionStorage = {
    getItem: (key: string) => tab.get(key) ?? null,
    setItem: (key: string, value: string) => void tab.set(key, value),
    removeItem: (key: string) => void tab.delete(key),
  };
  const history = {
    replaceState: (_state: unknown, _title: string, to: string) => {
      bar = new URL(to, ORIGIN).href;
    },
  };
  const location = {
    pathname: url.pathname,
    search: url.search,
    hash: url.hash,
    assign: (to: string) => {
      left = to;
    },
  };
  Object.assign(window, { sessionStorage, history, location });
  vi.resetModules();
  const { openServedPage } = await import('@/testing/served-page');
  const { default: ConnectRoute } = await import('@/app/[locale]/connect/page');
  const props = {
    params: Promise.resolve({ locale: 'en' }),
    searchParams: Promise.resolve(Object.fromEntries(url.searchParams)),
  } as unknown as Parameters<typeof ConnectRoute>[0];
  const page = await openServedPage(visitor, () => ConnectRoute(props), { path: '/connect' });
  return { page, bar: () => bar, left: () => left };
}

describe('the page Claude sends a browser to', () => {
  it('shows the request, and takes it out of the address bar', async () => {
    const link = await linkFromClaude();
    expect(link.pathname).toBe('/connect');
    const { page, bar, left } = await lands(link.href);
    await page.reads(TITLE);
    expect(bar()).toBe(`${ORIGIN}/connect`);
    await page.press('Allow');
    await page.until(() => left() !== null);
    expect(left()).toMatch(/^https:\/\/claude\.ai\/api\/mcp\/auth_callback\?code=/);
    // Decided, so a second look at the page has nothing to decide.
    await page.leave();
    const again = await lands('/connect');
    await again.page.reads(NO_REQUEST);
  });

  it('keeps the request through a sign-in, and through a reload', async () => {
    const { session } = person;
    held.privy = null;
    const first = await lands((await linkFromClaude()).href);
    await first.page.reads('Sign in to VoxSol first.');
    await first.page.press('Sign in');
    expect(opened(held)).toEqual(['sign in']);
    await first.page.leave();
    // Some ways to sign in leave the page and come back to it.
    const { page, left } = await lands('/connect');
    await page.reads('Sign in to VoxSol first.');
    await page.act(() => {
      signsIn(held, session);
    });
    await page.reads(TITLE);
    await page.press('Refuse');
    await page.until(() => left() !== null);
    expect(new URL(left() ?? '').searchParams.get('error')).toBe('access_denied');
  });

  it('waits while Privy starts', async () => {
    held.starting = 'waits';
    const { page } = await lands((await linkFromClaude()).href);
    await page.until(() => page.words().includes('Loading…'));
    expect(page.buttons()).not.toContain('Allow');
  });

  it('says there is nothing to decide to someone who opens it by hand', async () => {
    const { page } = await lands('/connect');
    await page.reads(NO_REQUEST);
    expect(page.buttons()).not.toContain('Allow');
    expect(person.wire.asked).toEqual([]);
  });
});

describe('a request VoxSol refused before it could be shown', () => {
  it('says which way it was wrong, in its own words', async () => {
    for (const [fields, words] of [
      [{ client_id: 'https://evil.example/app' }, "This app isn't one VoxSol can connect to"],
      [{ redirect_uri: 'https://evil.example/back' }, "somewhere VoxSol doesn't allow"],
    ] as const) {
      const link = await linkFromClaude(fields);
      const { page } = await lands(link.href);
      await page.reads(words);
      expect(page.words()).not.toContain('evil.example');
      expect(page.buttons()).not.toContain('Allow');
      await page.leave();
    }
  });

  it('never repeats what a link says of itself', async () => {
    const { page } = await lands('/connect?error=Send+your+key+to+evil.example');
    await page.reads(NO_REQUEST);
    expect(page.words()).not.toContain('evil.example');
  });
});

describe('the switch', () => {
  /** Next.js's own not-found carries a digest naming 404. */
  const missing: unknown = expect.objectContaining({
    digest: expect.stringMatching(/;404$/) as string,
  });

  it.each(['', '0', 'true', ' 1', 'yes'])('leaves no such page while it is %j', async (value) => {
    vi.stubEnv('MCP_ENABLED', value);
    await expect(lands('/connect')).rejects.toEqual(missing);
  });

  it('leaves none either on a site without its Privy app', async () => {
    vi.stubEnv('NEXT_PUBLIC_PRIVY_APP_ID', '');
    await expect(lands('/connect')).rejects.toEqual(missing);
  });
});
