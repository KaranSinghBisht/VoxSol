// The box in Swap that reads a sentence, and Swap in Hindi, in the real app
// (testing/whole-app.tsx). A sentence only fills the form: nothing is asked
// for until the person presses Check the swap.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deploy,
  member,
  moneyOf,
  type Deployment,
  type HeldApp,
  type Member,
} from '@/testing/whole-app';
import hi from '../../../../messages/hi.json';
import { CHECK, form, openSwap, sheet, sheetWords } from './swap-page';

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

const planned = () => person.wire.asked.filter((asked) => asked === 'POST /api/swaps').length;

describe('a sentence typed into Swap', () => {
  it('fills the form and starts nothing until the person checks it', async () => {
    const page = await openSwap();
    expect(await form(page)).toMatchObject({ amount: '' });
    await page.type('Or type it', '15 USDC ko SOL mein badlo');
    await page.press('Read it');
    await page.reads('Filled in above. Check it, then press Check the swap.');
    expect(await form(page)).toEqual({ from: 'USDC', to: 'SOL', amount: '15' });
    expect(planned()).toBe(0);
    await page.press(CHECK);
    await sheet(page);
    expect(sheetWords(page)).toContain('You swap 15 USDC (about ₹1,350)');
    expect(planned()).toBe(1);
  });

  it('takes the place of what was in the form, and of the sentence before it', async () => {
    const page = await openSwap();
    await form(page);
    await page.type('Amount', '7');
    await page.type('Or type it', 'swap 0.02 SOL to USDC');
    await page.press('Read it');
    expect(await form(page)).toEqual({ from: 'SOL', to: 'USDC', amount: '0.02' });
    await page.type('Or type it', '500 rupaye ka SOL kharido');
    await page.press('Read it');
    expect(await form(page)).toEqual({ from: 'USDC', to: 'SOL', amount: '500' });
    expect(page.holds('Amount in')).toBe('Rupees (₹)');
    await page.press(CHECK);
    await sheet(page);
    expect(sheetWords(page)).toContain('You swap 5.555555 USDC (about ₹500)');
  });

  it.each([
    ['Mummy ko 500 rupaye bhejo', "That name isn't in your contacts."],
    ['what is the price of SOL', 'This box only swaps tokens. To send money, use Send.'],
    ['swap 500 rupees of SOL to USDC', 'To swap SOL, give the amount in SOL, such as 0.05 SOL.'],
    ['USDC ko SOL mein badlo', 'How much? Please say an amount.'],
    ['10 USDC ko BONK mein badlo', "That token isn't supported yet."],
    ['cancel', 'Cleared. Nothing was swapped.'],
  ])('leaves the form as it was for "%s", and says why', async (sentence, why) => {
    const page = await openSwap();
    await form(page);
    await page.type('Amount', '7');
    await page.type('Or type it', sentence);
    await page.press('Read it');
    await page.reads(why);
    expect(await form(page)).toMatchObject({ amount: '7' });
    expect(planned()).toBe(0);
  });
});

describe('Swap in Hindi', () => {
  it('goes from the form to the money having moved', async () => {
    const page = await openSwap({ locale: 'hi' });
    await page.reads(hi.Swap.review);
    await page.choose(hi.Swap.fromLabel, 'USDC');
    await page.choose(hi.Swap.toLabel, 'SOL');
    await page.type(hi.Swap.amountLabel, '15');
    await page.press(hi.Swap.review);
    await page.until(() => page.buttons().includes(hi.Approval.approve));
    expect(page.words()).toContain(
      'आप Jupiter Ultra पर 15 USDC (लगभग ₹1,350) स्वैप करेंगे और कम से कम 0.09974023 SOL (लगभग ₹1,346) पाएंगे।',
    );
    await page.press(hi.Approval.approve);
    await page.reads(hi.Swap.swapped);
    expect(page.words()).toContain('15 USDC के बदले SOL।');
    expect(await moneyOf(person, person.main.address, 'USDC')).toBe(85_000_000n);
    expect(await moneyOf(person, person.main.address, 'SOL')).toBe(10_099_935_004n);
  });

  it('says why a swap cannot be made', async () => {
    const page = await openSwap({ locale: 'hi' });
    await page.reads(hi.Swap.review);
    await page.choose(hi.Swap.fromLabel, 'USDC');
    await page.choose(hi.Swap.toLabel, 'USDT');
    await page.type(hi.Swap.amountLabel, '15');
    person.jupiter.below = 50;
    await page.press(hi.Swap.review);
    await page.reads(hi.Swap.rate.out_of_bound_stable);
  });
});
