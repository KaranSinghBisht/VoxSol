// The way out where the easy facts are missing: on a phone that did not set
// the allowance up, with an account it cannot read, with Solana out of reach,
// with no allowance at all, and in Hindi. The page and the chain are those of
// exit-run.test.tsx.

import { DOLLAR } from '@voxsol/allowance/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Signer } from '@/features/signing/use-signer';
import type { Page } from '@/testing/open-page';
import { moment } from '@/testing/settle';
import { openBrowser } from './browser-world';
import { holdingOf, newcomer, openExits, setUp, type Newcomer } from './setup-page';
import { accountAt } from './spend-chain';
import { fakeWaits, inTime, says } from './waits';

const held = vi.hoisted(() => ({ signer: null as Signer | null }));
vi.mock('@privy-io/react-auth', () => ({ getAccessToken: () => Promise.resolve('session-token') }));
vi.mock('@/features/signing/use-signer', () => ({ useSigner: () => held.signer }));

const AI_ON = 'The AI can spend from this allowance';
const HOME = 'Your money is back in your main wallet.';
const CONFIRM = 'Confirm with passkey';
const UNCHECKED = 'We could not check your AI allowance.';
const UNREADABLE =
  'There is an allowance at this address that this version of VoxSol cannot read. Write to support@voxsol.app.';

let person: Newcomer;
beforeEach(async () => {
  person = await newcomer();
  held.signer = person.passkey.signer;
});

/** The same person and chain, on a phone that has stored nothing. */
function anotherPhone(): Newcomer {
  return { ...person, ...openBrowser(person.node.svm) };
}

/** Lets the page's first looks end, when there is nothing to wait for on the screen. */
async function quiet(page: Page): Promise<void> {
  for (let looks = 0; looks < 6; looks += 1) await page.act(moment);
}

describe('a phone that did not set the allowance up', () => {
  it('says so, takes the permission away, and brings the money home', async () => {
    await setUp(person);
    person.passkey.asked = 0;
    const page = await openExits(anotherPhone());
    await page.reads('This phone did not set up this account.');
    expect(page.words()).not.toContain('The AI');
    expect(page.buttons()).toEqual([
      'Remove this permission and bring my money home',
      'Remove this permission',
    ]);
    fakeWaits();
    await page.press('Remove this permission and bring my money home');
    await says(page, CONFIRM);
    expect(page.words()).toContain('This permission will not be able to spend again.');
    expect(page.words()).not.toContain('this phone kept');
    await page.press(CONFIRM);
    await says(page, HOME);
    expect(page.words()).not.toContain('The AI');
    expect(person.passkey.asked).toBe(1);
    expect(await holdingOf(person, 'main', 'USDC')).toBe(100n * DOLLAR);
  });

  it('calls the permission removed, not the AI off, once that is certain', async () => {
    await setUp(person);
    const other = anotherPhone();
    const page = await openExits(other);
    await page.reads('This phone did not set up this account.');
    fakeWaits();
    await page.press('Remove this permission and bring my money home');
    await says(page, CONFIRM);
    await page.press(CONFIRM);
    await says(page, HOME);
    other.node.pass(400n);
    await says(page, 'The permission is removed.');
    expect(page.words()).not.toContain('The AI is off.');
  });
});

describe('someone with no allowance', () => {
  it('sees nothing at all, with Solana in reach or not', async () => {
    const page = await openExits(person);
    await quiet(page);
    expect(page.words()).toBe('');
    await page.leave();
    person.node.failing.add('getMultipleAccounts');
    const later = await openExits(anotherPhone());
    await quiet(later);
    expect(later.words()).not.toContain(AI_ON);
    expect(later.buttons().length).toBeLessThanOrEqual(1);
  });
});

describe('Solana out of reach', () => {
  it('is said to someone who has an allowance, and Check again looks again', async () => {
    await setUp(person);
    person.node.failing.add('getMultipleAccounts');
    const page = await openExits(person);
    await page.reads(UNCHECKED);
    expect(page.buttons()).toEqual(['Check again']);
    person.node.failing.clear();
    await page.press('Check again');
    await page.reads(AI_ON);
    expect(page.words()).not.toContain(UNCHECKED);
  });

  it('only for the balances still lets the AI be stopped', async () => {
    await setUp(person);
    person.node.failing.add('getMinimumBalanceForRentExemption');
    const page = await openExits(person);
    await page.reads('What this allowance holds could not be read.');
    expect(page.buttons()).toEqual(['Only stop the AI']);
    fakeWaits();
    await page.press('Only stop the AI');
    await says(page, CONFIRM);
    await page.press(CONFIRM);
    await inTime(page, () => page.words().includes('Done. Checking once more'));
    person.node.failing.clear();
    person.node.pass(400n);
    await says(page, 'The AI is off.');
  });
});

describe('an account this version cannot read', () => {
  it('is said to be there, with where to write', async () => {
    await setUp(person);
    const raw = accountAt(person.node.svm, person.config);
    if (raw === null) throw new Error('There is no allowance.');
    const data = raw.data.slice();
    data.fill(0xff, 48);
    person.node.accounts.set(person.config, { ...raw, data });
    const page = await openExits(person);
    await page.reads(UNREADABLE);
    expect(page.buttons()).toEqual([]);
  });
});

describe('in Hindi', () => {
  it('goes from the card to the end', async () => {
    await setUp(person);
    const page = await openExits(person, { locale: 'hi' });
    await page.reads('AI इस allowance से खर्च कर सकता है');
    fakeWaits();
    await page.press('AI को रोकें और मेरा पैसा वापस लाएँ');
    await inTime(page, () => page.buttons().length === 4);
    const [confirm] = page.buttons();
    await page.press(confirm ?? '');
    await says(page, 'आपका पैसा आपके मुख्य वॉलेट में वापस आ गया है।');
    const latin = page.words().match(/[A-Za-z]{2,}/g) ?? [];
    expect(latin.filter((word) => !['AI', 'SOL', 'allowance'].includes(word))).toEqual([]);
  });
});
