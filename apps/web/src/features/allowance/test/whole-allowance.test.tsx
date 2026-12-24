// The AI allowance over the whole of VoxSol: set up from Home, paid from Ask and
// from Send, shown in the total and in Activity, stopped and brought home. The
// real app, its own routes, a real Postgres and the real Swig program
// (testing/whole-app.tsx). Each step's own cases are in setup-run.test.tsx,
// offer-live.test.tsx and exit-run.test.tsx.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { APPROVE, sheet } from '@/features/send/test/send-page';
import type { Page } from '@/testing/open-page';
import {
  comesTo,
  deploy,
  member,
  moneyOf,
  openApp,
  type Deployment,
  type HeldApp,
  type Member,
} from '@/testing/whole-app';
import { SECOND, toFirstApproval } from './setup-page';
import { closes, fakeWaits } from './waits';

const held = vi.hoisted((): HeldApp => ({ privy: null, db: null }));
vi.mock('@privy-io/react-auth', async () =>
  (await import('@/testing/privy-session')).privyReact(held),
);
vi.mock('@privy-io/react-auth/solana', async () =>
  (await import('@/testing/privy-session')).privySolana(held),
);
vi.mock('@privy-io/react-auth/ui', () => ({ useUpdateEmail: () => ({}) }));
vi.mock('@voxsol/db', async (actual) => ({
  ...(await actual<object>()),
  createDb: () => held.db,
}));
vi.mock('@voxsol/solana/jupiter', async (actual) =>
  (await import('@/testing/on-server')).onServer(await actual()),
);

let deployment: Deployment;
let person: Member;
beforeAll(async () => {
  deployment = await deploy(held);
});
afterAll(() => deployment.database.stop());
beforeEach(async () => {
  person = await member(held, deployment);
});

/** Presses a button once it is there and can be pressed. */
async function tap(page: Page, button: string): Promise<void> {
  await page.until(() => page.buttons().includes(button) && !page.button(button).off);
  await page.press(button);
}

/** Home, with an allowance of 5 USDC and 0.03 SOL for Mummy just set up. */
async function withAllowance(): Promise<Page> {
  const page = await openApp();
  await page.reads('Total value');
  await toFirstApproval(person, page);
  await tap(page, 'Approve');
  await page.reads(SECOND);
  await tap(page, 'Approve');
  await page.reads('The allowance is set up.');
  return page;
}

/** Asks on Home, and waits for the allowance's own sheet, which opens by itself. */
async function ask(page: Page, words: string): Promise<void> {
  await page.type('Ask VoxSol', words);
  await page.press('Ask');
  await page.reads('From your AI allowance');
}

/** What Activity lists, newest first, each with its title and its amounts. */
async function activity(page: Page): Promise<string> {
  await page.go('Activity');
  await page.reads('Check on Solana Explorer');
  const words = page.words();
  return words.slice(words.indexOf('record of the network.'), words.indexOf('Refresh'));
}

/** The server reuses balances for 15 seconds: later, Home shows them as they are now. */
async function homeLater(page: Page): Promise<string> {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 16_000 });
  await page.go('Home');
  await page.reads('Total value');
  return page.words();
}

const FROM_AI = 'Pay from the AI allowance';
const FROM_MAIN = 'Pay from my main wallet';
const dollars = (owner: Member['mummy']) => moneyOf(person, owner, 'USDC');

describe('an allowance', () => {
  it('is set up under two passkeys, and is then in Activity and in the total', async () => {
    const page = await withAllowance();
    expect(person.session.asked).toBe(2);
    const listed = await activity(page);
    expect(listed.split('To your AI allowance (not a sale)')).toHaveLength(3);
    expect(listed).toContain('Out: 0.04649732 SOL Out: 5 USDC');
    expect(listed).not.toContain('outside VoxSol');
    const home = await homeLater(page);
    expect(home).toContain('SOL, USDC and USDT, with your AI allowance ₹1,52,748.15');
    expect(home).toContain('USDC USD Coin ₹8,550.00 95 USDC');
    expect(home).toContain('AI allowance Kept apart from your main wallet ₹883.87 0.03213868 SOL');
    expect(home).toContain('3.137254 USDC left today. It does not refill.');
  });

  it('is on Home right after Ask, with its way out, before the wallet and its safety', async () => {
    const page = await withAllowance();
    await homeLater(page);
    await page.reads('In it now');
    const words = page.words();
    const order = ['Total value', 'Ask VoxSol', 'In it now', 'Keep your wallet safe'];
    const places = order.map((each) => words.indexOf(each));
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((a, b) => a - b));
    const stop = page.buttons().indexOf('Stop the AI and bring my money home');
    expect(stop).toBeGreaterThan(page.buttons().indexOf('Ask'));
    expect(stop).toBeLessThan(page.buttons().indexOf('Sign out'));
  });

  it('pays from Ask with one tap and no passkey, and the main wallet is untouched', async () => {
    const page = await withAllowance();
    await ask(page, 'send 1 usdc to mummy');
    expect(page.words()).toContain('You send 1 USDC (about ₹90) to Mummy');
    expect(page.words()).toContain(`Full address ${person.mummy} 2.137254 USDC left today`);
    expect(page.buttons()).not.toContain('Pay from my main wallet');
    expect(await dollars(person.mummy)).toBe(0n);
    await tap(page, 'Approve');
    await page.reads('1 USDC to Mummy. Solana has confirmed it.');
    expect(await dollars(person.mummy)).toBe(1_000_000n);
    expect(await dollars(person.main.address)).toBe(95_000_000n);
    expect(person.session.asked).toBe(2);
    await page.reads('In it now 0.00065024 SOL 0.03148844 SOL, wrapped for swaps 4 USDC');
    expect(page.words()).toContain('2.137254 USDC left today. It does not refill.');
    const listed = await activity(page);
    expect(listed).toContain('Sent by your AI To Mummy Out: 1 USDC');
    expect(listed).not.toContain('outside VoxSol');
    const home = await homeLater(page);
    expect(home).toContain('USDC USD Coin ₹8,550.00 95 USDC');
    expect(home).toContain(
      'AI allowance Kept apart from your main wallet ₹793.87 0.03213868 SOL 4 USDC',
    );
  });

  it('is offered above the main wallet in Send, and either one can pay', async () => {
    const page = await withAllowance();
    await page.go('Send');
    await page.reads('Check the transaction');
    await page.choose('To', 'Mummy');
    await page.choose('Token', 'USDC');
    await page.type('Amount', '1');
    await page.until(() => page.buttons().includes(FROM_AI));
    const buttons = page.buttons();
    expect(buttons.indexOf(FROM_AI)).toBeLessThan(buttons.indexOf(FROM_MAIN));
    await tap(page, FROM_AI);
    await page.reads('From your AI allowance');
    expect(page.buttons()).not.toContain(FROM_MAIN);
    await page.press('Cancel');
    await tap(page, FROM_MAIN);
    await sheet(page);
    expect(page.words()).toContain('From your main wallet');
    await page.press(APPROVE);
    await page.reads('1 USDC to Mummy. Sent, and final.');
    expect(await dollars(person.main.address)).toBe(94_000_000n);
    expect(person.session.asked).toBe(3);
  });

  it('is offered above the main wallet in Swap too', async () => {
    const page = await withAllowance();
    await page.go('Swap');
    await page.reads('Check the swap');
    await page.choose('You give', 'USDC');
    await page.choose('You get', 'USDT');
    await page.type('Amount', '1');
    const mine = 'Swap with the AI allowance';
    await page.until(() => page.buttons().includes(mine));
    const buttons = page.buttons();
    expect(buttons.indexOf(mine)).toBeLessThan(buttons.indexOf('Swap from my main wallet'));
    expect(buttons).not.toContain('Check the swap');
  });

  it('is seen to have paid after a reload in the middle of a payment', async () => {
    const page = await withAllowance();
    await ask(page, 'send 1 usdc to mummy');
    person.node.hold = true;
    await tap(page, 'Approve');
    await page.reads('Sent. Waiting for Solana to confirm');
    await closes(page);
    const again = await openApp();
    await again.reads('3.137254 USDC left today. It does not refill.');
    fakeWaits();
    await again.act(() => {
      person.node.hold = false;
      person.node.land();
    });
    await comesTo(person, again, '2.137254 USDC left today. It does not refill.');
    vi.useRealTimers();
    expect(await dollars(person.mummy)).toBe(1_000_000n);
    expect(await activity(again)).toContain('Sent by your AI To Mummy Out: 1 USDC');
  });

  it('is stopped and brought home under one passkey, and Ask offers it no more', async () => {
    const page = await withAllowance();
    await tap(page, 'Stop the AI and bring my money home');
    await page.reads('You receive at least 0.03873252 SOL (about ₹523) and 5 USDC (about ₹450).');
    await tap(page, 'Confirm with passkey');
    await page.reads('Your money is back in your main wallet.');
    // Its own look at the chain follows the exit's: the two never go on contradicting each other.
    await page.until(() => !page.words().includes('The allowance is set up.'));
    expect(page.words()).not.toContain('left today');
    expect(person.session.asked).toBe(3);
    expect(await dollars(person.main.address)).toBe(100_000_000n);
    await page.type('Ask VoxSol', 'send 1 usdc to mummy');
    await page.press('Ask');
    await page.until(() => page.buttons().includes(FROM_MAIN));
    expect(page.words()).not.toContain('From your AI allowance');
    expect(page.buttons()).not.toContain(FROM_AI);
    const listed = await activity(page);
    expect(listed).toContain(
      'Back from your AI allowance (not a sale) In: 0.03873252 SOL In: 5 USDC',
    );
    expect(listed).toContain('What your AI had left for network fees. In: 0.009995 SOL');
    expect(listed).not.toContain('not in your contacts');
    expect(listed).not.toContain('outside VoxSol');
  });
});
