// What a visitor who has not signed in downloads before they tap "Sign in".

import { beforeEach, expect, it, vi } from 'vitest';
import { openIdlePage, SPARING } from '@/testing/idle-page';
import { runHook } from '@/testing/run-hook';
import { settle } from '@/testing/settle';
import { usePrivyAhead } from '../use-privy-account';

let loads: number;

beforeEach(() => {
  loads = 0;
  vi.resetModules();
  vi.doMock('../privy-account', () => {
    loads += 1;
    return { PrivyAccount: () => null };
  });
});

const visit = (likely = true) =>
  runHook((is: boolean) => {
    usePrivyAhead('en', is);
  }, likely);

it('comes only once the page has loaded and is idle', async () => {
  const page = openIdlePage();
  await visit();
  expect(page.waitsForIdle()).toBe(false);
  page.loaded();
  expect([page.waitsForIdle(), loads]).toEqual([true, 0]);
  await settle(page.idle);
  await vi.waitFor(() => {
    expect(loads).toBe(1);
  });
});

it.each(SPARING)('is nothing for someone who %s', async (_who, connection) => {
  const page = openIdlePage(connection);
  await visit();
  page.loaded();
  expect(page.waitsForIdle()).toBe(false);
});

it('is nothing where nobody can sign in, or somebody already has', async () => {
  const page = openIdlePage();
  await visit(false);
  page.loaded();
  expect(page.waitsForIdle()).toBe(false);
});

it('is called off for someone who leaves before the page has loaded', async () => {
  const page = openIdlePage();
  const visitor = await visit();
  await visitor.leave();
  page.loaded();
  expect(page.waitsForIdle()).toBe(false);
});

it('is called off for someone who leaves before the page is idle', async () => {
  const page = openIdlePage();
  const visitor = await visit();
  page.loaded();
  await visitor.leave();
  expect(page.waitsForIdle()).toBe(false);
});
