// The wallet page when Privy's code does not download, as on a train: the
// visitor is told, and trying again works without a new page.

import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { newDevice } from '@/features/allowance/test/browser-world';
import { openPage } from '@/testing/open-page';
import { HomeAccount } from '../home-account';
import { rememberSignedIn } from '../signed-in-flag';

const UNREACHABLE = "Couldn't reach VoxSol. Please try again.";
const HERE = 'Privy has the page from here.';

/** What the browser gets for Privy's part of the app from now on. */
function chunkIs(state: 'there' | 'broken') {
  vi.resetModules();
  vi.doMock('../privy-account', () => {
    if (state === 'broken') throw new Error('This chunk did not download.');
    return { PrivyAccount: () => <p>{HERE}</p> };
  });
}

const opens = () =>
  openPage(
    <HomeAccount
      appId="made-up"
      rpcUrls={[]}
      inApp={{ kind: 'none', pageUrl: null }}
      regionAllowed
      signedOutContent={<p>A picture.</p>}
    />,
  );

beforeEach(() => {
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  newDevice();
  chunkIs('broken');
});

it('says so to someone who tapped "Sign in", and the next tap tries again', async () => {
  const page = await opens();
  await page.press('Sign in');
  await page.reads(UNREACHABLE);
  expect(page.button('Sign in').off).toBe(false);
  expect(page.focused()).toBe('Sign in');
  expect(page.words()).toContain('A picture.');
  chunkIs('there');
  await page.press('Sign in');
  await page.reads(HERE);
  expect(page.words()).not.toContain(UNREACHABLE);
});

it('says so to someone who signed in here before, and never shows them "Sign in"', async () => {
  rememberSignedIn(true);
  const page = await opens();
  await page.reads(UNREACHABLE);
  expect(page.buttons()).toEqual(['Try again']);
  expect(page.words()).not.toContain('A picture.');
  chunkIs('there');
  await page.press('Try again');
  await page.reads(HERE);
});
