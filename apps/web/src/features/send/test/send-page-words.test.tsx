// The box in Send that reads a sentence, and Send in Hindi, in the real app
// (testing/whole-app.tsx). On 14 Dec 2026 this box started a payment from the
// main wallet at once, so the AI allowance's offer under the form never
// showed. It fills the form now, and only the form starts a payment.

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
import { form, openSend, sheet, sheetWords } from './send-page';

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

const planned = () => person.wire.asked.filter((asked) => asked === 'POST /api/sends').length;

describe('a sentence typed into Send', () => {
  it('fills the form and starts nothing until the person checks it', async () => {
    const page = await openSend();
    expect(await form(page)).toMatchObject({ amount: '' });
    await page.type('Or type it', 'Mummy ko 500 rupaye bhejo');
    await page.press('Read it');
    await page.reads('Filled in above. Check it, then choose which money pays.');
    expect(await form(page)).toEqual({ to: 'Mummy', token: 'USDC', amount: '500' });
    expect(page.holds('Amount in')).toBe('Rupees (₹)');
    expect(planned()).toBe(0);
    await page.press('Check the transaction');
    await sheet(page);
    expect(sheetWords(page)).toContain('You send 5.555555 USDC (about ₹500) to Mummy');
    expect(planned()).toBe(1);
  });

  it('takes the place of what was in the form, and of the sentence before it', async () => {
    const page = await openSend();
    await form(page);
    await page.type('Amount', '7');
    await page.type('Or type it', 'send 2 USDC to Ravi');
    await page.press('Read it');
    expect(await form(page)).toEqual({ to: 'Ravi', token: 'USDC', amount: '2' });
    await page.type('Or type it', 'Didi ko 0.02 SOL bhejo');
    await page.press('Read it');
    expect(await form(page)).toEqual({ to: 'Didi', token: 'SOL', amount: '0.02' });
  });

  it.each([
    ['Chacha ko 2 USDC bhejo', "That name isn't in your contacts."],
    ['10 USDC ko SOL mein badlo', 'This box only sends money to a contact.'],
    ['Mummy ko 500 rupaye SOL bhejo', 'To send SOL, give the amount in SOL, such as 0.05 SOL.'],
    ['cancel', 'Cleared. Nothing was sent.'],
  ])('leaves the form as it was for "%s", and says why', async (sentence, why) => {
    const page = await openSend();
    await form(page);
    await page.type('Amount', '7');
    await page.type('Or type it', sentence);
    await page.press('Read it');
    await page.reads(why);
    expect(await form(page)).toMatchObject({ amount: '7' });
    expect(planned()).toBe(0);
  });
});

describe('Send in Hindi', () => {
  it('goes from the form to the money having moved', async () => {
    const page = await openSend({ locale: 'hi' });
    await page.reads(hi.Send.review);
    await page.choose(hi.Send.contactLabel, 'Mummy');
    await page.choose(hi.Send.tokenLabel, 'USDC');
    await page.type(hi.Send.amountLabel, '1.5');
    await page.press(hi.Send.review);
    await page.until(() => page.buttons().includes(hi.Approval.approve));
    await page.press(hi.Approval.approve);
    await page.reads(hi.Send.sent);
    expect(await moneyOf(person, person.mummy, 'USDC')).toBe(1_500_000n);
  });
});
