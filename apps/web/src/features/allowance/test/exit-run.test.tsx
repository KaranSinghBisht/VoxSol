// The way out of an allowance, pressed the way a person presses it: stop the
// AI, bring the money home, and every way that can go wrong on the way to
// Solana. The buttons, the checks, the storage and the RPC client are the
// app's own, and the chain runs the real Swig program.

import { DOLLAR, SOL } from '@voxsol/allowance/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Signer } from '@/features/signing/use-signer';
import type { Page } from '@/testing/open-page';
import { JOURNAL_STORE } from '../database';
import { ASHA } from './browser-world';
import { journalNow } from './offer-page';
import { NODE_URL } from './lite-node';
import { leaveOpen } from './passkey-world';
import { holdingOf, newcomer, openExits, setUp, type Newcomer } from './setup-page';
import { accountAt } from './spend-chain';
import { closes, fakeWaits, inBlocks, inTime, outlive, pressHeld, says } from './waits';

const held = vi.hoisted(() => ({ signer: null as Signer | null }));
vi.mock('@privy-io/react-auth', () => ({ getAccessToken: () => Promise.resolve('session-token') }));
vi.mock('@/features/signing/use-signer', () => ({ useSigner: () => held.signer }));

const AI_ON = 'The AI can spend from this allowance';
const AI_OFF = 'The AI is off. Your money is still in its wallet.';
const HOME = 'Your money is back in your main wallet.';
const BOTH = 'Stop the AI and bring my money home';
const STOP = 'Only stop the AI';
const CONFIRM = 'Confirm with passkey';
const PASSKEY = 'Waiting for your passkey...';
const SENT = 'Waiting for Solana to confirm...';
const PROVING = 'Done. Checking once more that nothing else turned it back on...';
const NOTHING_MOVED = 'That did not go through, and nothing moved. Try again.';
const FEE_PAID = 'That did not go through. Only the network fee was paid. Try again.';

let person: Newcomer;
beforeEach(async () => {
  person = await newcomer();
  held.signer = person.passkey.signer;
  await setUp(person);
  person.passkey.asked = 0;
  person.node.sent.length = 0;
});

const mainLamports = () => accountAt(person.node.svm, person.main.address)?.lamports ?? 0n;
const slotNow = () => person.node.svm.getClock().slot;

/** Opens the card, presses one of its buttons, and waits for the sheet. */
async function toSheet(button = BOTH): Promise<Page> {
  const page = await openExits(person);
  await page.reads(AI_ON);
  fakeWaits();
  await page.press(button);
  await says(page, CONFIRM);
  return page;
}

/** The passkey is refused the next time it is asked for, in the way Privy says it. */
function refuse(type: string, message = 'no'): void {
  person.passkey.given = () => {
    person.passkey.given = () => Promise.resolve();
    return Promise.reject(Object.assign(new Error(message), { type }));
  };
}

/** Signs and sends an exit the network holds back, and closes the page. */
async function leaveMidway(button = BOTH): Promise<void> {
  const page = await toSheet(button);
  await pressHeld(person.node, page, CONFIRM, SENT);
  await closes(page);
}

describe('stopping the AI and bringing the money home', () => {
  it('says what comes home, what stays and what it costs, before the passkey', async () => {
    const page = await toSheet();
    expect(page.words()).toContain('The AI will not be able to spend again.');
    expect(page.words()).toContain('0.03873252 SOL 5 USDC Network fee : 0.000015 SOL');
    expect(page.words()).toContain('The allowance wallet keeps 0.00065024 SOL');
    expect(page.words()).toContain('0.01 SOL this phone kept for the AI');
    expect(page.button(BOTH).off).toBe(true);
    expect(person.passkey.asked).toBe(0);
    expect(person.node.sent).toHaveLength(0);
  });

  it('moves what the sheet said, asking for the passkey once', async () => {
    const before = mainLamports();
    const page = await toSheet();
    await page.press(CONFIRM);
    await says(page, HOME);
    expect(person.passkey.asked).toBe(1);
    // The exit's own figure, less its fee, and then the fee money, less its own.
    expect(mainLamports() - before).toBe(38_732_520n - 15_000n + SOL / 100n - 5_000n);
    expect(await holdingOf(person, 'main', 'USDC')).toBe(100n * DOLLAR);
    expect(await holdingOf(person, 'allowance', 'USDC')).toBeNull();
    expect(page.words()).toContain(PROVING);
    expect(page.buttons()).toEqual([]);
    expect(await journalNow()).toEqual({ status: 'empty' });
  });

  it("needs nothing but Solana: VoxSol's own server is never asked", async () => {
    const asked = vi.spyOn(globalThis, 'fetch');
    const page = await toSheet();
    await page.press(CONFIRM);
    await says(page, HOME);
    await says(page, 'The AI is off.', inBlocks(person.node));
    const places = asked.mock.calls.map(([url]) => new URL(url as string).origin);
    expect([...new Set(places)]).toEqual([NODE_URL]);
  });

  it('says the AI is off only once nothing signed before can still land', async () => {
    const page = await toSheet();
    await page.press(CONFIRM);
    await says(page, HOME);
    const home = slotNow();
    await outlive(person.node, page, 100n);
    expect(page.words()).toContain(PROVING);
    expect(page.words()).not.toContain('The AI is off.');
    await says(page, 'The AI is off.', inBlocks(person.node));
    expect(page.words()).not.toContain(PROVING);
    // A signature lives 150 blocks, and the node asked may be 75 behind.
    expect(slotNow() - home).toBeGreaterThan(225n);
  });

  it('leaves everything as it was on Cancel', async () => {
    const page = await toSheet();
    await page.press('Cancel');
    expect(page.words()).not.toContain(CONFIRM);
    expect(page.buttons()).toEqual([BOTH, STOP]);
    expect(page.button(BOTH).off).toBe(false);
    expect(person.node.sent).toHaveLength(0);
  });
});

describe('the passkey', () => {
  it('is said to be waited for, with nothing to press until it is given', async () => {
    const page = await toSheet();
    const give = leaveOpen(person.passkey);
    await page.press(CONFIRM);
    await says(page, PASSKEY);
    expect(page.buttons()).toEqual([BOTH, STOP]);
    expect(page.button(BOTH).off).toBe(true);
    expect(page.button(STOP).off).toBe(true);
    await page.press(BOTH);
    expect(person.passkey.asked).toBe(1);
    await page.act(give);
    await says(page, HOME);
  });

  it.each([
    ['closed', 'client_error', 'MFA canceled', ''],
    ['left too long', 'mfa_timeout', 'no', ''],
    ['wrong', 'missing_or_invalid_mfa', 'no', "Your passkey or code couldn't be verified"],
  ])('that is %s sends nothing, and the sheet comes back', async (_how, type, message, said) => {
    const page = await toSheet();
    refuse(type, message);
    await page.press(CONFIRM);
    await inTime(page, () => person.passkey.asked === 1 && page.buttons().includes(CONFIRM));
    expect(page.words()).toContain(said);
    expect(person.node.sent).toHaveLength(0);
    await page.press(CONFIRM);
    await says(page, HOME);
  });
});

describe('an exit that does not go through', () => {
  it('that never lands moved nothing, and Try again brings a new sheet', async () => {
    const page = await toSheet();
    const before = mainLamports();
    await pressHeld(person.node, page, CONFIRM, SENT);
    person.node.pass(400n);
    await says(page, NOTHING_MOVED);
    expect(mainLamports()).toBe(before);
    person.node.hold = false;
    await page.press('Try again');
    await says(page, CONFIRM);
    expect(page.words()).not.toContain(NOTHING_MOVED);
    await page.press(CONFIRM);
    await says(page, HOME);
    expect(person.passkey.asked).toBe(2);
  });

  it('that lands and fails says what it cost, and the next try leaves the accounts open', async () => {
    const page = await toSheet();
    person.node.decide = () => false;
    await page.press(CONFIRM);
    await says(page, FEE_PAID);
    expect(page.words()).toContain('Closing the empty accounts did not go through');
    expect(page.words()).toContain(AI_ON);
    person.node.decide = null;
    await page.press('Try again');
    await says(page, CONFIRM);
    expect(page.words()).not.toContain(FEE_PAID);
    expect(page.words()).toContain('Closing the empty accounts did not go through');
    expect(page.words()).toContain('The empty USDC account stays open.');
    await page.press(CONFIRM);
    await says(page, HOME);
    expect(await holdingOf(person, 'allowance', 'USDC')).toBe(0n);
    expect(await holdingOf(person, 'main', 'USDC')).toBe(100n * DOLLAR);
  });

  it('that cannot be told is treated as still on, and can be stopped again', async () => {
    const page = await toSheet();
    await pressHeld(person.node, page, CONFIRM, SENT);
    person.node.pass(20_000n);
    await says(page, 'We cannot tell yet whether the AI was stopped, so treat it as still on.');
    person.node.hold = false;
    await page.press(BOTH);
    await says(page, CONFIRM);
    await page.press(CONFIRM);
    await says(page, HOME);
  });
});

describe('without Solana', () => {
  it('at the button, nothing is sent, and Try again checks once more', async () => {
    const page = await openExits(person);
    await page.reads(AI_ON);
    fakeWaits();
    person.node.failing.add('simulateTransaction');
    await page.press(BOTH);
    await says(page, 'We could not check this with Solana. Nothing was sent.');
    person.node.failing.clear();
    await page.press('Try again');
    await says(page, CONFIRM);
    expect(page.words()).not.toContain('Nothing was sent.');
  });

  it('after the passkey, nothing is signed', async () => {
    const page = await toSheet();
    person.passkey.given = () => {
      person.node.failing.add('simulateTransaction');
      return Promise.resolve();
    };
    await page.press(CONFIRM);
    await says(page, 'We could not check this with Solana. Nothing was sent.');
    expect(person.node.sent).toHaveLength(0);
    expect(await journalNow()).toEqual({ status: 'empty' });
  });
});

describe('a page closed in the middle', () => {
  it('says the money is home once it is, and then that the AI is off', async () => {
    await leaveMidway();
    const later = await openExits(person);
    await says(later, 'was signed and Solana has not confirmed it yet.');
    expect(later.buttons()).toEqual(['Check again', 'Send the same one again', BOTH, STOP]);
    person.node.hold = false;
    person.node.land();
    await says(later, HOME);
    expect(later.words()).toContain(PROVING);
    expect(await holdingOf(person, 'main', 'USDC')).toBe(100n * DOLLAR);
    expect(person.passkey.asked).toBe(1);
    await says(later, 'The AI is off.', inBlocks(person.node));
  });

  it('looks once more before it calls a stop done', async () => {
    await leaveMidway(STOP);
    person.node.hold = false;
    person.node.land();
    const later = await openExits(person);
    await says(later, PROVING);
    expect(later.words()).not.toContain('The AI is off.');
    expect(later.buttons()).toEqual(['Bring my money home']);
    await says(later, AI_OFF, inBlocks(person.node));
  });

  it('says nothing moved when it never landed, and Try again brings the same exit', async () => {
    await leaveMidway();
    person.node.pass(400n);
    person.node.hold = false;
    const later = await openExits(person);
    await says(later, NOTHING_MOVED);
    await later.press('Try again');
    await says(later, CONFIRM);
    expect(later.words()).toContain('This comes back to your main wallet');
    await later.press(CONFIRM);
    await says(later, HOME);
  });

  it('believes the account when the network has forgotten the transaction', async () => {
    await leaveMidway();
    person.node.hold = false;
    person.node.land();
    person.node.forget();
    person.node.pass(20_000n);
    const later = await openExits(person);
    await says(later, PROVING);
    expect(later.words()).toContain(HOME);
    expect(later.words()).not.toContain('We cannot tell yet');
  });

  it('cannot tell, and says so, when the account still lets the AI spend', async () => {
    await leaveMidway();
    person.node.pass(20_000n);
    const later = await openExits(person);
    await says(later, 'We cannot tell yet whether the AI was stopped, so treat it as still on.');
    expect(later.words()).toContain(AI_ON);
    expect(later.buttons()).toEqual([BOTH, STOP]);
  });

  it('is never held back by a saved step that was damaged', async () => {
    person.database.seed(JOURNAL_STORE, { userId: ASHA, operation: 'pay', signature: 'damaged' });
    const page = await toSheet();
    expect(page.words()).toContain('A step saved on this phone is damaged, so the AI can');
    await page.press(CONFIRM);
    await says(page, HOME);
  });

  it('sends the very same step again, with no passkey', async () => {
    await leaveMidway();
    const later = await openExits(person);
    await says(later, 'was signed and Solana has not confirmed it yet.');
    person.node.hold = false;
    await later.press('Send the same one again');
    await says(later, HOME);
    expect(person.node.sent[1]).toBe(person.node.sent[0]);
    expect(person.passkey.asked).toBe(1);
  });
});
