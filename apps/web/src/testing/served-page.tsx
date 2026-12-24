import { PathnameContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime';
import { cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { openPage, type Page } from './open-page';
import type { TestLocale } from './render-screen';

/** Someone's visit to a page, as Next.js tells the page about it. */
export interface Visit {
  /** Hindi when it says so. */
  readonly locale?: TestLocale;
  /** What follows the language in the address, such as "/wallet". */
  readonly path?: string;
  /** What their browser says of itself, and Vercel of where they are. */
  readonly headers?: Readonly<Record<string, string>>;
  /** Whether the whole page is in their window, for what waits until it is seen. */
  readonly inView?: boolean;
}

/** Where a test file keeps the visit its mocks of Next.js read. */
export interface HeldVisit {
  visit: Visit;
}

/** What the browser of an ordinary laptop in India sends to voxsol.app. */
const LAPTOP = {
  'user-agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  'x-forwarded-host': 'voxsol.app',
  'x-forwarded-proto': 'https',
  'x-vercel-ip-country': 'IN',
};

/** For tests: `next/headers`, with what this visit's browser sent. */
export function nextHeaders(held: HeldVisit) {
  return { headers: () => Promise.resolve(new Headers({ ...LAPTOP, ...held.visit.headers })) };
}

/** For tests: `next/root-params`, which Next.js makes from the address: its language. */
export function nextRootParams(held: HeldVisit) {
  return { locale: () => Promise.resolve(held.visit.locale ?? 'en') };
}

type Props = Readonly<Record<string, unknown>>;

const onServer = (type: unknown): type is (props: Props) => Promise<ReactNode> =>
  typeof type === 'function' && type.constructor.name === 'AsyncFunction';

/** Draws whatever a prop holds, if it is something to draw. */
async function drawnProp(held: unknown): Promise<unknown> {
  if (Array.isArray(held)) return Promise.all(held.map(drawnProp));
  return isValidElement(held) ? drawnElement(held) : held;
}

async function drawnElement(element: ReactElement): Promise<ReactNode> {
  const { type } = element;
  const { children, ...props } = element.props as Props;
  if (onServer(type)) {
    return drawnProp(await type({ ...props, children })) as Promise<ReactNode>;
  }
  const names = Object.keys(props);
  const values = await Promise.all(Object.values(props).map(drawnProp));
  const drawn = Object.fromEntries(names.map((name, at) => [name, values[at]]));
  if (children === undefined) return cloneElement(element, drawn);
  const inside = (await drawnProp(children)) as ReactNode;
  // Children written side by side stay so: React asks no key of them.
  return Array.isArray(inside)
    ? cloneElement(element, drawn, ...(inside as ReactNode[]))
    : cloneElement(element, drawn, inside);
}

/**
 * Does what the server does with a page: runs its async components, and
 * leaves the rest for the browser. React's own client cannot run those.
 */
export async function drawnOnServer(page: ReactNode): Promise<ReactNode> {
  return (await drawnProp(await page)) as ReactNode;
}

/**
 * For tests: opens one of the app's own pages, drawn by the server for this
 * visit and then taken over by the visitor's browser.
 */
export async function openServedPage(
  held: HeldVisit,
  page: () => ReactNode | Promise<ReactNode>,
  visit: Visit = {},
): Promise<Page> {
  held.visit = visit;
  const { locale = 'en', path = '', inView } = visit;
  const screen = await drawnOnServer(await page());
  return openPage(screen, {
    locale,
    inView,
    around: (children) => (
      <PathnameContext.Provider value={`/${locale}${path}`}>{children}</PathnameContext.Provider>
    ),
  });
}
