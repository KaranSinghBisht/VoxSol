// What is around every page: the frame the server draws for each visit, the
// two pages for when something breaks, and what a phone keeps on its home
// screen.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { AppRouterInstance } from 'next/dist/shared/lib/app-router-context.shared-runtime';
import type { ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { newDevice } from '@/features/allowance/test/browser-world';
import { SetupNotice } from '@/features/auth/setup-notice';
import { ErrorReporting } from '@/observability/browser/error-reporting';
import { APP_ID } from '@/server/test/support/route-requests';
import type { HeldVisit, Visit } from '@/testing/served-page';
import { flagColours } from '@/theme/flag-colours';
import LocaleLayout, { generateMetadata } from '../[locale]/layout';
import manifest from '../manifest';

const visitor = vi.hoisted((): HeldVisit => ({ visit: {} }));
vi.mock('next/headers', async () => (await import('@/testing/served-page')).nextHeaders(visitor));
vi.mock('next/root-params', async () =>
  (await import('@/testing/served-page')).nextRootParams(visitor),
);
vi.mock('next/server', async (actual) => ({
  ...(await actual<object>()),
  connection: () => Promise.resolve(),
}));
// Next.js makes these from the font files as it builds.
vi.mock('@/theme/fonts', () => ({ fontVariables: 'the-fonts' }));

const reported = vi.hoisted((): unknown[] => []);
vi.mock('@/observability/browser/browser-sentry', () => ({
  startBrowserSentry: () => (error: unknown) => void reported.push(error),
}));

beforeEach(() => {
  reported.length = 0;
  onTestFinished(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  newDevice();
  vi.stubEnv('NEXT_PUBLIC_PRIVY_APP_ID', APP_ID);
  vi.stubEnv('SITE_ORIGIN', 'https://voxsol.app');
  vi.stubEnv('VERCEL_ENV', 'production');
});

type Html = ReactElement<Readonly<Record<string, unknown>>>;

/** The page's own `<html>`, as the server draws it for this visit. */
async function framed(visit: Visit = {}): Promise<Html> {
  visitor.visit = visit;
  const props = { children: 'The page.', params: Promise.resolve({ locale: 'en' }) };
  return (await LocaleLayout(props)) as Html;
}

/** What the frame holds, in the order it is drawn: the page or a notice, then error reporting. */
const inside = (html: Html) => {
  const body = html.props.children as ReactElement<{ readonly children: readonly unknown[] }>;
  const [words, reporting] = body.props.children as readonly [
    ReactElement<{ readonly children: unknown }>,
    ReactElement | false,
  ];
  return { page: words.props.children, reporting };
};

describe('the frame around every page', () => {
  it('speaks the page’s language and wears the visitor’s colours', async () => {
    const { props } = await framed({ locale: 'hi', headers: { 'x-vercel-ip-country': 'JP' } });
    expect(props).toMatchObject({ lang: 'hi', className: 'the-fonts', 'data-country': 'JP' });
    const style = props.style as Readonly<Record<string, string>>;
    expect([style['--wave-1'], style['--wave-2'], style['--wave-3']]).toEqual(flagColours('JP'));
  });

  it('holds the page, and tells the browser of error reporting only when it is on', async () => {
    const quiet = await framed();
    expect(inside(quiet)).toEqual({ page: 'The page.', reporting: false });
    expect(quiet.props['data-error-reporting']).toBeUndefined();
    const dsn = `https://${'a'.repeat(32)}@o1.ingest.sentry.io/1`;
    vi.stubEnv('SENTRY_DSN', dsn);
    const on = await framed();
    expect(on.props['data-error-reporting']).toBe('on');
    expect((inside(on).reporting as ReactElement).type).toBe(ErrorReporting);
    expect(JSON.stringify(on.props)).not.toContain('a'.repeat(32));
  });

  it('draws no page at all on a site without its Privy app', async () => {
    vi.stubEnv('NEXT_PUBLIC_PRIVY_APP_ID', '');
    const { page } = inside(await framed());
    expect((page as ReactElement).type).toBe(SetupNotice);
    // It stops the request there: a wallet never runs without sign-in.
    vi.stubEnv('NODE_ENV', 'production');
    expect(() => renderToStaticMarkup(<SetupNotice />)).toThrow('Sign-in is not configured');
    // Only a developer is told what to do about it.
    vi.stubEnv('NODE_ENV', 'development');
    expect(renderToStaticMarkup(<SetupNotice />)).toContain('NEXT_PUBLIC_PRIVY_APP_ID');
  });

  it('names the site for a shared link, and keeps the beta out of search results', async () => {
    visitor.visit = {};
    const english = await generateMetadata();
    expect(english).toMatchObject({
      metadataBase: new URL('https://voxsol.app'),
      title: 'VoxSol',
      robots: { index: false, follow: false },
      openGraph: { images: [{ url: '/share.jpg', width: 1200, height: 630 }] },
    });
    visitor.visit = { locale: 'hi' };
    expect((await generateMetadata()).description).not.toBe(english.description);
  });
});

/** Error reporting is on or off, as the frame told the browser, and the pages load after it. */
async function broken(which: 'locale' | 'global', reporting = true) {
  vi.resetModules();
  const dataset = reporting ? { errorReporting: 'on' } : {};
  vi.stubGlobal('document', { documentElement: { dataset } });
  const { openServedPage } = await import('@/testing/served-page');
  const { default: LocaleError } = await import('../[locale]/error');
  const { default: GlobalError } = await import('../global-error');
  /** What is in its `<body>`: a test's page has one already. */
  const InBody = (props: Parameters<typeof GlobalError>[0]) => {
    const html = GlobalError(props) as Html;
    return (html.props.children as Html).props.children as ReactNode;
  };
  const error = new Error('SELECT * FROM users failed');
  const again = vi.fn();
  const screen =
    which === 'locale' ? (
      <LocaleError error={error} retry={again} />
    ) : (
      <InBody error={error} retry={again} />
    );
  return { page: await openServedPage(visitor, () => screen), again, error };
}

describe('when something breaks', () => {
  it('says so in plain words, never the error itself, and tries again', async () => {
    const { page, again, error } = await broken('locale');
    expect(page.words()).toContain('Something went wrong');
    expect(page.words()).not.toContain('SELECT');
    await page.press('Try again');
    expect(again).toHaveBeenCalledOnce();
    expect(page.button('Back to home').leads).toBe('/en');
    await page.until(() => reported.length > 0);
    expect(reported).toEqual([error]);
  });

  it('sends nothing anywhere while error reporting is off', async () => {
    const { page } = await broken('locale', false);
    await page.reads('Something went wrong');
    await page.act(() => undefined);
    expect(reported).toEqual([]);
  });

  it('says it in both languages when even the frame broke', async () => {
    const { page, again, error } = await broken('global');
    expect(page.words()).toContain('Something went wrong');
    expect(page.words()).toContain('कुछ गड़बड़ हो गई');
    expect(page.words()).not.toContain('SELECT');
    await page.press('Try again / फिर कोशिश करें');
    expect(again).toHaveBeenCalledOnce();
    await page.until(() => reported.length > 0);
    expect(reported).toEqual([error]);
  });
});

describe('trying again, inside the boundary Next.js really puts around both pages', () => {
  /** A page the server could not draw: it stays broken until the server is asked for it again. */
  async function brokenOnServer(which: 'locale' | 'global') {
    vi.resetModules();
    vi.stubGlobal('document', { documentElement: { dataset: {} } });
    // Next.js lets a search engine's robot past the boundary, by its name.
    Object.assign(window, { navigator: { userAgent: 'A phone' } });
    const { openServedPage } = await import('@/testing/served-page');
    const { ErrorBoundary } = await import('next/dist/client/components/error-boundary');
    const { AppRouterContext } =
      await import('next/dist/shared/lib/app-router-context.shared-runtime');
    const { default: LocaleError } = await import('../[locale]/error');
    const { default: GlobalError } = await import('../global-error');
    const InBody = (props: Parameters<typeof GlobalError>[0]) => {
      const html = GlobalError(props) as Html;
      return (html.props.children as Html).props.children as ReactNode;
    };
    // React says each error a boundary caught on the console: here it is meant to happen.
    const quiet = vi.spyOn(console, 'error').mockReturnValue(undefined);
    onTestFinished(() => {
      quiet.mockRestore();
    });
    let served = false;
    const Page = () => {
      if (!served) throw new Error('the database was away for a moment');
      return <p>The wallet is back.</p>;
    };
    const router = { refresh: () => void (served = true) } as unknown as AppRouterInstance;
    const screen = (
      <AppRouterContext.Provider value={router}>
        <ErrorBoundary errorComponent={which === 'locale' ? LocaleError : InBody}>
          <Page />
        </ErrorBoundary>
      </AppRouterContext.Provider>
    );
    return openServedPage(visitor, () => screen);
  }

  it.each([
    ['locale', 'Try again'],
    ['global', 'Try again / फिर कोशिश करें'],
  ] as const)('the %s page asks the server for the page again', async (which, button) => {
    const page = await brokenOnServer(which);
    await page.press(button);
    await page.reads('The wallet is back.');
  });
});

describe('the app on a phone’s home screen', () => {
  /** A PNG says its own width and height after its signature. */
  function sizeOf(src: string): string {
    const png = readFileSync(fileURLToPath(new URL(`../../../public${src}`, import.meta.url)));
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    return `${String(png.readUInt32BE(16))}x${String(png.readUInt32BE(20))}`;
  }

  it('opens the wallet, with icons that are there and as big as it says', () => {
    const { start_url, scope, icons = [] } = manifest();
    expect([start_url, scope]).toEqual(['/wallet', '/']);
    expect(icons.map(({ src }) => sizeOf(src))).toEqual(icons.map(({ sizes }) => sizes));
    expect(icons.map(({ purpose }) => purpose)).toContain('maskable');
  });
});
