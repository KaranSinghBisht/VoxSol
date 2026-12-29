// What a visitor who has not signed in downloads before they tap "Sign in".

import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { runHook } from '@/testing/run-hook';
import { settle } from '@/testing/settle';
import { usePrivyAhead } from '../use-privy-account';

let loads: number;
let page: { loaded: () => void; idle: () => void; waitsForIdle: () => boolean };

/** A page that is still loading. The test says when it has loaded and when nobody is busy. */
function openPage(connection?: { saveData?: boolean; effectiveType?: string }) {
  const onLoad = new Set<() => void>();
  const onIdle = new Map<number, () => void>();
  const document = { readyState: 'interactive' };
  const run = (work: Iterable<() => void>) => {
    for (const each of [...work]) each();
  };
  vi.stubGlobal('document', document);
  vi.stubGlobal('navigator', { connection });
  vi.stubGlobal('window', {
    addEventListener: (_name: 'load', work: () => void) => onLoad.add(work),
    removeEventListener: (_name: 'load', work: () => void) => onLoad.delete(work),
    requestIdleCallback: (work: () => void) => (onIdle.set(onIdle.size + 1, work), onIdle.size),
    cancelIdleCallback: (id: number) => onIdle.delete(id),
  });
  page = {
    loaded: () => {
      document.readyState = 'complete';
      run(onLoad);
    },
    idle: () => {
      run(onIdle.values());
      onIdle.clear();
    },
    waitsForIdle: () => onIdle.size > 0,
  };
}

beforeEach(() => {
  loads = 0;
  vi.resetModules();
  vi.doMock('../privy-account', () => {
    loads += 1;
    return { PrivyAccount: () => null };
  });
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
});

const visit = (likely = true) =>
  runHook((is: boolean) => {
    usePrivyAhead('en', is);
  }, likely);

it('comes only once the page has loaded and is idle', async () => {
  openPage();
  await visit();
  expect(page.waitsForIdle()).toBe(false);
  page.loaded();
  expect([page.waitsForIdle(), loads]).toEqual([true, 0]);
  await settle(page.idle);
  await vi.waitFor(() => {
    expect(loads).toBe(1);
  });
});

it.each([
  ['asked to spare their data', { saveData: true }],
  ['has a very slow connection', { effectiveType: '2g' }],
  ['has the slowest connection there is', { effectiveType: 'slow-2g' }],
])('is nothing for someone who %s', async (_who, connection) => {
  openPage(connection);
  await visit();
  page.loaded();
  expect(page.waitsForIdle()).toBe(false);
});

it('is nothing where nobody can sign in, or somebody already has', async () => {
  openPage();
  await visit(false);
  page.loaded();
  expect(page.waitsForIdle()).toBe(false);
});

it('is called off for someone who leaves first', async () => {
  openPage();
  const early = await visit();
  await early.leave();
  page.loaded();
  expect(page.waitsForIdle()).toBe(false);

  openPage();
  const late = await visit();
  page.loaded();
  await late.leave();
  expect(page.waitsForIdle()).toBe(false);
});
