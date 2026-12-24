// Home's two allowance cards on one screen: the one that sets an allowance
// up, and the one that stops it. What one of them does, the other knows,
// and neither says what is not so.

import { DOLLAR, SOL } from '@voxsol/allowance/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Signer } from '@/features/signing/use-signer';
import type { Page } from '@/testing/open-page';
import {
  holdingOf,
  newcomer,
  openHome,
  OPEN_SETUP,
  SECOND,
  setUp,
  toFirstApproval,
  type Newcomer,
} from './setup-page';
import { accountAt } from './spend-chain';
import { fakeWaits, inTime, says } from './waits';

const held = vi.hoisted(() => ({ signer: null as Signer | null }));
vi.mock('@privy-io/react-auth', () => ({ getAccessToken: () => Promise.resolve('session-token') }));
vi.mock('@/features/signing/use-signer', () => ({ useSigner: () => held.signer }));

const CARD = 'Let an AI spend for you, within limits';
const AI_ON = 'The AI can spend from this allowance';
const AI_OFF = 'The AI is off. Your money is still in its wallet.';
const HOME = 'Your money is back in your main wallet.';
const BOTH = 'Stop the AI and bring my money home';

let person: Newcomer;
beforeEach(async () => {
  person = await newcomer();
  held.signer = person.passkey.signer;
});

/** Presses one of the exit card's buttons, and confirms the sheet it opens. */
async function confirm(page: Page, button: string): Promise<void> {
  await page.press(button);
  await page.reads('Confirm with passkey');
  await page.press('Confirm with passkey');
}

const mainLamports = () => accountAt(person.node.svm, person.main.address)?.lamports ?? 0n;

describe('an allowance that works', () => {
  it('is offered its way out, and no second allowance', async () => {
    await setUp(person);
    const home = await openHome(person);
    await home.reads(AI_ON);
    expect(home.words()).not.toContain(CARD);
    expect(home.buttons()).toEqual([BOTH, 'Only stop the AI']);
  });
});

describe('stopping only the AI', () => {
  it('is not called a setup that stopped halfway, then or after a reload', async () => {
    await setUp(person);
    const home = await openHome(person);
    await home.reads(AI_ON);
    fakeWaits();
    await confirm(home, 'Only stop the AI');
    await says(home, AI_OFF);
    expect(home.words()).not.toContain('halfway');
    expect(home.buttons()).toEqual(['Bring my money home']);
    await home.leave();
    vi.useRealTimers();
    const later = await openHome(person);
    await later.reads(AI_OFF);
    expect(later.words()).not.toContain('halfway');
    expect(later.words()).not.toContain(CARD);
    expect(later.buttons()).toEqual(['Bring my money home']);
  });

  it('offers a new allowance once the money is home as well', async () => {
    await setUp(person);
    const home = await openHome(person);
    await home.reads(AI_ON);
    fakeWaits();
    const before = person.node.sent.length;
    await confirm(home, 'Only stop the AI');
    await says(home, AI_OFF);
    // The stop, and the phone's own fee money after it. This chain forgets a blockhash at the next step.
    await inTime(home, () => person.node.sent.length === before + 2);
    await confirm(home, 'Bring my money home');
    await says(home, HOME);
    await home.reads(CARD);
    expect(await holdingOf(person, 'main', 'USDC')).toBe(100n * DOLLAR);
  });
});

describe('an allowance set up on this screen', () => {
  it('can be stopped there, and another set up', async () => {
    const home = await openHome(person);
    await toFirstApproval(person, home);
    await home.press('Approve');
    await home.reads(SECOND);
    await home.press('Approve');
    await home.reads('The allowance is set up.');
    await home.reads(AI_ON);
    fakeWaits();
    await confirm(home, BOTH);
    await says(home, HOME);
    await home.reads(CARD);
    expect(home.words()).not.toContain('The allowance is set up.');
    expect(home.words()).not.toContain('Checking this step.');
    await toFirstApproval(person, home);
    await home.press('Approve');
    await home.reads(SECOND);
    await home.press('Approve');
    await home.reads('The allowance is set up.');
    expect(await holdingOf(person, 'main', 'USDC')).toBe(95n * DOLLAR);
  });
});

describe('a setup that stopped halfway', () => {
  it('goes home from the exit card with its fee money, and can start again', async () => {
    const before = mainLamports();
    const home = await openHome(person);
    await toFirstApproval(person, home);
    await home.press('Approve');
    await home.reads(SECOND);
    await home.press('Cancel');
    await home.reads('This setup stopped halfway');
    await home.leave();
    const later = await openHome(person);
    await later.reads(AI_OFF);
    fakeWaits();
    await confirm(later, 'Bring my money home');
    await says(later, HOME);
    await later.reads(CARD);
    expect(later.words()).not.toContain('fee money');
    // Out for good: what the two accounts hold, and the fees of three transactions.
    const stays = [person.config, person.wallet].map(
      (at) => accountAt(person.node.svm, at)?.lamports ?? 0n,
    );
    const kept = stays.reduce((sum, lamports) => sum + lamports, 0n);
    expect(before - mainLamports()).toBe(kept + 15_000n + 15_000n + 5_000n);
  });

  it('says its fee money is still here when the setup card brought the rest home', async () => {
    const home = await openHome(person);
    await toFirstApproval(person, home);
    await home.press('Approve');
    await home.reads(SECOND);
    await home.press('Cancel');
    await home.until(() => home.buttons().includes('Move home'));
    await home.press('Move home');
    await home.reads('0.01 SOL of the fee money stayed on this phone.');
    const before = mainLamports();
    fakeWaits();
    await home.press('Bring it home');
    await says(home, HOME);
    expect(mainLamports() - before).toBe(SOL / 100n - 5_000n);
    expect(home.words()).not.toContain('fee money');
    expect(home.buttons()).toEqual([OPEN_SETUP]);
  });
});
