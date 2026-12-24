// A setup in three steps, for three people, left while the AI can already
// spend: what the sheet says then, and what its two ways out do. The page and
// the chain are those of setup-run.test.tsx.

import { DOLLAR } from '@voxsol/allowance/testing';
import { discoverAllowances } from '@voxsol/allowance';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Signer } from '@/features/signing/use-signer';
import type { Page } from '@/testing/open-page';
import {
  holdingOf,
  newcomer,
  openHome,
  openSetup,
  toFirstApproval,
  type Newcomer,
} from './setup-page';
import { accountAt } from './spend-chain';
import { fakeWaits, says } from './waits';

const held = vi.hoisted(() => ({ signer: null as Signer | null }));
vi.mock('@privy-io/react-auth', () => ({ getAccessToken: () => Promise.resolve('session-token') }));
vi.mock('@/features/signing/use-signer', () => ({ useSigner: () => held.signer }));

const HALFWAY = 'This setup stopped halfway, and it is not finished from here.';
const AI_ON = 'The AI can already spend from it. Stop it, or move the money home.';
const STOPPED = 'The AI is stopped.';
const HOME = 'The money is back in your wallet.';
const CARD = 'Let an AI spend for you, within limits';

let person: Newcomer;
beforeEach(async () => {
  person = await newcomer();
  held.signer = person.passkey.signer;
});

/** The permissions on the allowance, besides the person's own. */
async function permissions(): Promise<number> {
  const { svm } = person.node;
  const found = await discoverAllowances(person.main.address, (addresses) =>
    Promise.resolve({
      slot: svm.getClock().slot,
      accounts: addresses.map((at) => accountAt(svm, at)),
    }),
  );
  const [account] = found.ok ? found.accounts : [];
  if (account?.kind !== 'ours') throw new Error('There is no allowance.');
  return account.view.roles.filter((role) => role.id !== 0).length;
}

/** Approves the step on the sheet, and waits until the chain has taken it. */
async function approve(page: Page): Promise<void> {
  const before = person.node.sent.length;
  await page.press('Approve');
  await page.until(() => person.node.sent.length === before + 1);
}

/** Two of the three steps landed, and the person cancelled the last. */
async function twoLanded(open = openSetup): Promise<Page> {
  const page = await open(person);
  await toFirstApproval(person, page, true);
  await approve(page);
  await page.until(() => page.buttons().includes('Cancel') && !page.button('Approve').off);
  expect(await permissions()).toBe(0);
  await approve(page);
  await page.until(() => page.buttons().includes('Cancel') && !page.button('Approve').off);
  expect(await permissions()).toBeGreaterThan(0);
  await page.press('Cancel');
  await page.until(() => page.buttons().includes('Stop') && page.buttons().includes('Move home'));
  return page;
}

describe('a setup for three people', () => {
  it('asks three times, and ends with an allowance', async () => {
    const page = await openSetup(person);
    await toFirstApproval(person, page, true);
    await approve(page);
    await page.until(() => page.buttons().includes('Approve') && !page.button('Approve').off);
    await approve(page);
    await page.until(() => page.buttons().includes('Approve') && !page.button('Approve').off);
    await approve(page);
    await page.reads('The allowance is set up.');
    expect(person.passkey.asked).toBe(3);
  });
});

describe('left once the AI can spend', () => {
  it('says so, and Stop comes first', async () => {
    const page = await twoLanded();
    expect(page.words()).toContain(HALFWAY);
    expect(page.words()).toContain(AI_ON);
    expect(page.buttons()).toEqual(['Stop', 'Move home']);
  });

  it('stops the AI, and then brings the money home', async () => {
    const page = await twoLanded();
    await page.press('Stop');
    await page.reads(STOPPED);
    expect(await permissions()).toBe(0);
    await page.until(() => page.buttons().join() === 'Move home' && !page.button('Move home').off);
    expect(page.words()).not.toContain(AI_ON);
    await page.press('Move home');
    await page.reads(HOME);
    expect(await holdingOf(person, 'main', 'USDC')).toBe(100n * DOLLAR);
    await page.reads(CARD);
  });

  it('says the same after a reload, on the card that has the way out', async () => {
    const page = await twoLanded();
    await page.leave();
    const later = await openHome(person);
    await later.reads('The AI can spend from this allowance');
    await later.reads(AI_ON);
    fakeWaits();
    await later.press('Stop the AI and bring my money home');
    await says(later, 'Confirm with passkey');
    await later.press('Confirm with passkey');
    await says(later, 'Your money is back in your main wallet.');
    await says(later, CARD);
    expect(await permissions()).toBe(0);
    expect(await holdingOf(person, 'main', 'USDC')).toBe(100n * DOLLAR);
  });
});
