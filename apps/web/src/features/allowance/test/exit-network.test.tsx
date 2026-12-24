// The way out on a bad network: Solana goes quiet while the sheet lies open,
// after the passkey, or while it is asked whether the AI is really off. The
// card never says more than it knows, and never leaves the person without a
// way out. The page and the chain are those of exit-run.test.tsx.

import { DOLLAR } from '@voxsol/allowance/testing';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { Signer } from '@/features/signing/use-signer';
import type { Page } from '@/testing/open-page';
import { journalNow } from './offer-page';
import { holdingOf, newcomer, openExits, setUp, type Newcomer } from './setup-page';
import { fakeWaits, inBlocks, inTime, outlive, pressHeld, says } from './waits';

const held = vi.hoisted(() => ({ signer: null as Signer | null }));
vi.mock('@privy-io/react-auth', () => ({ getAccessToken: () => Promise.resolve('session-token') }));
vi.mock('@/features/signing/use-signer', () => ({ useSigner: () => held.signer }));

const AI_ON = 'The AI can spend from this allowance';
const AI_OFF = 'The AI is off.';
const HOME = 'Your money is back in your main wallet.';
const BOTH = 'Stop the AI and bring my money home';
const STOP = 'Only stop the AI';
const CONFIRM = 'Confirm with passkey';
const SENT = 'Waiting for Solana to confirm...';
const PROVING = 'Done. Checking once more that nothing else turned it back on...';
const CANNOT_TELL = 'We cannot tell yet whether the AI was stopped, so treat it as still on.';
const UNCHECKED = 'We could not check this with Solana. Nothing was sent.';

let person: Newcomer;
beforeEach(async () => {
  person = await newcomer();
  held.signer = person.passkey.signer;
  await setUp(person);
  person.passkey.asked = 0;
  person.node.sent.length = 0;
});

async function toSheet(button = BOTH): Promise<Page> {
  const page = await openExits(person);
  await page.reads(AI_ON);
  fakeWaits();
  await page.press(button);
  await says(page, CONFIRM);
  return page;
}

describe('a sheet left open', () => {
  it('is taken away once Solana no longer answers, and Try again brings it back', async () => {
    const page = await toSheet();
    person.node.failing.add('simulateTransaction');
    await says(page, UNCHECKED);
    expect(page.buttons()).not.toContain(CONFIRM);
    expect(page.words()).toContain(AI_ON);
    person.node.failing.clear();
    await page.press('Try again');
    await says(page, CONFIRM);
    await page.press(CONFIRM);
    await says(page, HOME);
    expect(person.passkey.asked).toBe(1);
  });
});

describe('an exit Solana says nothing about', () => {
  /** Signs an exit on a network that never answers, until the card stops waiting. */
  async function leftWaiting(): Promise<Page> {
    const page = await toSheet();
    await pressHeld(person.node, page, CONFIRM, SENT);
    await says(page, CANNOT_TELL);
    expect(page.words()).toContain(AI_ON);
    return page;
  }

  it('is not waited for without end, and Check again finds it once it lands', async () => {
    const page = await leftWaiting();
    person.node.hold = false;
    person.node.land();
    await page.press('Check again');
    await says(page, HOME);
    expect(page.words()).not.toContain(CANNOT_TELL);
    expect(person.passkey.asked).toBe(1);
    expect(await holdingOf(person, 'main', 'USDC')).toBe(100n * DOLLAR);
  });

  it('that landed after all is found by sending it again too', async () => {
    const page = await leftWaiting();
    person.node.hold = false;
    person.node.land();
    await page.press('Send the same one again');
    await says(page, HOME);
    expect(page.words()).not.toContain(CANNOT_TELL);
    expect(person.passkey.asked).toBe(1);
  });

  it('can be sent again just as it was signed, once Solana takes it', async () => {
    const page = await leftWaiting();
    person.node.failing.add('sendTransaction');
    await page.press('Send the same one again');
    await says(page, SENT);
    await inTime(page, () => page.buttons().includes('Send the same one again'));
    expect(page.words()).toContain(CANNOT_TELL);
    person.node.failing.clear();
    person.node.hold = false;
    await page.press('Send the same one again');
    await says(page, HOME);
    expect(person.node.sent[1]).toBe(person.node.sent[0]);
    expect(person.passkey.asked).toBe(1);
  });
});

describe('the last look, before the AI is called off', () => {
  it('is not skipped while Solana cannot say how far it is', async () => {
    const page = await toSheet(STOP);
    person.node.failing.add('getEpochInfo');
    await page.press(CONFIRM);
    await says(page, PROVING);
    person.node.pass(1_000n);
    await inTime(
      page,
      () => person.node.calls.filter((each) => each === 'getEpochInfo').length > 20,
    );
    expect(page.words()).not.toContain(AI_OFF);
    person.node.failing.clear();
    await outlive(person.node, page, 100n);
    expect(page.words()).not.toContain(AI_OFF);
    await says(page, AI_OFF, inBlocks(person.node));
  });

  it('is taken again when the account itself cannot be read', async () => {
    const page = await toSheet(STOP);
    await page.press(CONFIRM);
    await says(page, PROVING);
    person.node.failing.add('getMultipleAccounts');
    await says(page, 'We could not check whether the AI is still on.', inBlocks(person.node));
    expect(page.words()).not.toContain(AI_OFF);
    person.node.failing.clear();
    await says(page, AI_OFF, inBlocks(person.node));
  });
});

describe('a phone that falls asleep between the passkey and the sending', () => {
  it('sends nothing that old, and brings a new sheet', async () => {
    const page = await toSheet();
    let asleep = 0;
    const awake = Date.now.bind(Date);
    vi.spyOn(Date, 'now').mockImplementation(() => awake() + asleep);
    onTestFinished(() => void vi.restoreAllMocks());
    person.passkey.beforeSigning = () => {
      person.passkey.beforeSigning = null;
      asleep += 60_000;
    };
    await page.press(CONFIRM);
    await says(page, 'That took a while, so we checked again.');
    await says(page, CONFIRM);
    expect(person.node.sent).toHaveLength(0);
    expect(await journalNow()).toEqual({ status: 'empty' });
    await page.press(CONFIRM);
    await says(page, HOME);
  });
});
