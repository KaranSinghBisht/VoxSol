// A setup that stopped between its steps, as a person sees it: what the
// screen says about their money, what its buttons do, and that every way
// out brings the money home. The real screens over the real Swig program.

import { findAllowanceTokenAccount } from '@voxsol/allowance';
import { DOLLAR, setTokenAccount, SOL, USDC } from '@voxsol/allowance/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Signer } from '@/features/signing/use-signer';
import type { Page } from '@/testing/open-page';
import { rescanLanding } from '../setup/landing-view';
import { journalNow } from './offer-page';
import { leaveOpen } from './passkey-world';
import {
  holdingOf,
  newcomer,
  openSetup,
  SECOND,
  toFirstApproval,
  type Newcomer,
} from './setup-page';
import { accountAt } from './spend-chain';
import { fakeWaits, outlive } from './waits';

const held = vi.hoisted(() => ({ signer: null as Signer | null }));
vi.mock('@privy-io/react-auth', () => ({ getAccessToken: () => Promise.resolve('session-token') }));
vi.mock('@/features/signing/use-signer', () => ({ useSigner: () => held.signer }));

const DONE = 'The allowance is set up.';
const HALFWAY = 'This setup stopped halfway';
const AI_OFF = 'The AI cannot spend from it.';
const HOME = 'The money is back in your wallet.';
const SENT = 'Sent. Waiting for Solana to confirm...';
const NOTHING_MOVED = 'That did not go through, and nothing moved.';
const CARD = 'Let an AI spend for you, within limits';

let person: Newcomer;
beforeEach(async () => {
  person = await newcomer();
  held.signer = person.passkey.signer;
});

const mainLamports = () => accountAt(person.node.svm, person.main.address)?.lamports ?? 0n;

/** Up to the second step's sheet, with the first one landed and the money in. */
async function firstLanded(): Promise<Page> {
  const page = await openSetup(person);
  await toFirstApproval(person, page);
  await page.press('Approve');
  await page.reads(SECOND);
  return page;
}

/** The way out is ready to be pressed. */
async function canMoveHome(page: Page): Promise<void> {
  await page.until(() => page.buttons().includes('Move home') && !page.button('Move home').off);
}

/** Stopped halfway by a Cancel at the second step. */
async function cancelled(): Promise<Page> {
  const page = await firstLanded();
  await page.press('Cancel');
  await canMoveHome(page);
  return page;
}

describe('a setup that stops halfway', () => {
  it('brings the money home, and offers no Stop while the AI has no permission', async () => {
    const page = await cancelled();
    expect(page.words()).toContain(HALFWAY);
    expect(page.words()).toContain(AI_OFF);
    // The step that was cancelled is not what this button does.
    expect(page.words()).not.toContain('set aside for rent');
    expect(page.buttons()).toEqual(['Move home']);
    await page.press('Move home');
    await page.reads(HOME);
    expect(await holdingOf(person, 'main', 'USDC')).toBe(100n * DOLLAR);
    expect(await holdingOf(person, 'allowance', 'USDC')).toBeNull();
    // Out: two network fees, the fee money this phone keeps, and what the two accounts hold for good.
    const stays = [person.config, person.wallet].map(
      (at) => accountAt(person.node.svm, at)?.lamports ?? 0n,
    );
    const kept = stays.reduce((sum, lamports) => sum + lamports, 0n) + SOL / 100n + 2n * 15_000n;
    expect(mainLamports()).toBe(10n * SOL - kept);
  });

  it('can be set up again at once, and the second one is a new allowance', async () => {
    const page = await cancelled();
    await page.press('Move home');
    await page.reads(CARD);
    expect(page.words()).toContain(HOME);
    await toFirstApproval(person, page);
    expect(page.words()).not.toContain(HOME);
    await page.press('Approve');
    await page.reads(SECOND);
    await page.press('Approve');
    await page.reads(DONE);
    expect(await holdingOf(person, 'allowance', 'USDC')).toBeNull();
    expect(await holdingOf(person, 'main', 'USDC')).toBe(95n * DOLLAR);
  });

  it.each([
    ['the network dropped', true, NOTHING_MOVED],
    ['landed and failed', false, 'That did not go through. Only the network fee was paid.'],
  ])('offers the way out after a second step that %s', async (_how, drops, says) => {
    const page = await firstLanded();
    fakeWaits();
    if (drops) person.node.hold = true;
    else person.node.decide = () => false;
    await page.press('Approve');
    await page.until(() => person.node.sent.length === 2);
    if (drops) await outlive(person.node, page, 400n);
    await page.reads(HALFWAY);
    expect(page.words()).toContain(says);
    person.node.hold = false;
    person.node.decide = null;
    await canMoveHome(page);
    await page.press('Move home');
    await page.reads(HOME);
    expect(await holdingOf(person, 'main', 'USDC')).toBe(100n * DOLLAR);
  });

  it('lets the second step be tried again when it was never sent, beside the way out', async () => {
    const page = await openSetup(person);
    await toFirstApproval(person, page);
    person.passkey.beforeSigning = () => person.node.failing.add('simulateTransaction');
    await page.press('Approve');
    await page.reads(NOTHING_MOVED);
    person.passkey.beforeSigning = null;
    person.node.failing.clear();
    expect(page.buttons()).toContain('Try again');
    expect(page.buttons()).not.toContain('Stop');
    await page.press('Try again');
    await page.reads(SECOND);
    await page.press('Approve');
    await page.reads(DONE);
  });

  it('says so when it cannot look for the way out, and looks again when asked', async () => {
    const page = await firstLanded();
    person.node.failing.add('getMultipleAccounts');
    await page.press('Cancel');
    await page.reads('Your AI allowance could not be checked just now.');
    expect(page.buttons()).toEqual(['Try again']);
    person.node.failing.clear();
    await page.press('Try again');
    await canMoveHome(page);
    expect(page.words()).not.toContain('could not be checked');
  });

  it('goes back to the card when the money went home another way', async () => {
    const page = await cancelled();
    const other = await openSetup(person);
    await canMoveHome(other);
    await other.press('Move home');
    await other.reads(HOME);
    await other.leave();
    await page.act(() => {
      rescanLanding();
    });
    await page.reads(CARD);
    expect(page.buttons()).toEqual(['Continue']);
  });
});

describe('a halfway setup after a reload', () => {
  it('is found again, and is not finished from there', async () => {
    await (await firstLanded()).leave();
    const later = await openSetup(person);
    await later.reads(HALFWAY);
    await canMoveHome(later);
    expect(later.buttons()).toEqual(['Move home']);
    await later.press('Move home');
    await later.reads(HOME);
    expect(await holdingOf(person, 'main', 'USDC')).toBe(100n * DOLLAR);
  });

  it('brings home the one that holds the money, not an older empty one', async () => {
    const first = await cancelled();
    await first.press('Move home');
    await first.reads(HOME);
    await first.leave();
    await (await firstLanded()).leave();
    expect(await holdingOf(person, 'main', 'USDC')).toBe(95n * DOLLAR);
    const later = await openSetup(person);
    await later.reads(HALFWAY);
    await canMoveHome(later);
    await later.press('Move home');
    await later.reads(HOME);
    expect(await holdingOf(person, 'main', 'USDC')).toBe(100n * DOLLAR);
  });

  it('waits for a step still on its way, then says where it stands', async () => {
    const page = await openSetup(person);
    await toFirstApproval(person, page);
    person.node.hold = true;
    await page.press('Approve');
    await page.reads(SENT);
    await page.leave();
    expect((await journalNow()).status).toBe('ok');
    fakeWaits();
    const later = await openSetup(person);
    await later.act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(later.words()).toBe('');
    person.node.hold = false;
    person.node.land();
    await outlive(person.node, later, 1n);
    await later.reads(HALFWAY);
    expect(await journalNow()).toEqual({ status: 'empty' });
  });
});

describe('a way out that does not go through', () => {
  it('says it waits for the passkey, and holds the button', async () => {
    const page = await cancelled();
    const give = leaveOpen(person.passkey);
    await page.press('Move home');
    await page.reads('Waiting for your passkey...');
    expect(page.button('Move home').off).toBe(true);
    await page.act(give);
    await page.reads(HOME);
  });

  it('says nothing when the passkey prompt is closed, and is there to press again', async () => {
    const page = await cancelled();
    const before = page.words();
    const asked = person.passkey.asked;
    person.passkey.given = () =>
      Promise.reject(Object.assign(new Error('MFA canceled'), { type: 'client_error' }));
    await page.press('Move home');
    await page.until(() => person.passkey.asked === asked + 1 && !page.button('Move home').off);
    expect(page.words()).toBe(before);
  });

  it('says nothing moved when the passkey is wrong, or the network drops it', async () => {
    const page = await cancelled();
    person.passkey.given = () =>
      Promise.reject(Object.assign(new Error('no'), { type: 'missing_or_invalid_mfa' }));
    await page.press('Move home');
    await page.reads(NOTHING_MOVED);
    person.passkey.given = () => Promise.resolve();
    fakeWaits();
    person.node.hold = true;
    await page.press('Move home');
    await page.reads(SENT);
    expect(page.words()).not.toContain(NOTHING_MOVED);
    expect(page.button('Move home').off).toBe(true);
    const asked = person.passkey.asked;
    await page.press('Move home');
    expect(person.passkey.asked).toBe(asked);
    await outlive(person.node, page, 400n);
    await page.reads(NOTHING_MOVED);
    person.node.hold = false;
    await page.press('Move home');
    await page.reads(HOME);
  });

  it('says only the fee was paid when it landed and failed', async () => {
    const page = await cancelled();
    person.node.decide = () => false;
    await page.press('Move home');
    await page.reads('That did not go through. Only the network fee was paid.');
    expect(await holdingOf(person, 'allowance', 'USDC')).toBe(5n * DOLLAR);
  });

  it('does not say it failed when it cannot tell', async () => {
    const page = await cancelled();
    fakeWaits();
    person.node.hold = true;
    await page.press('Move home');
    await page.until(() => person.node.sent.length === 2);
    await outlive(person.node, page, 20_000n);
    await page.reads('We could not tell whether that went through, so we looked again.');
    expect(page.words()).not.toContain('did not go through');
  });

  it('shows what changed when more money has come in, and asks again', async () => {
    const page = await cancelled();
    const usdc = await findAllowanceTokenAccount(person.wallet, USDC);
    person.passkey.given = () => {
      setTokenAccount(person.node.svm, usdc, USDC, person.wallet, 6n * DOLLAR);
      return Promise.resolve();
    };
    await page.press('Move home');
    await page.reads('This changed: what this step does. Please check it again.');
    expect(person.node.sent).toHaveLength(1);
    await page.press('Move home');
    await page.reads(HOME);
    expect(await holdingOf(person, 'main', 'USDC')).toBe(101n * DOLLAR);
  });
});
