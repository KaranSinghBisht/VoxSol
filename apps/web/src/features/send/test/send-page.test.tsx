// Send as a person uses it: the real signed-in app, the site's own routes, a
// real Postgres and the real token programs. Only what is outside VoxSol is
// stood in for (testing/whole-app.tsx).

import { generateKeyPairSigner, lamports } from '@solana/kit';
import { SOL } from '@voxsol/allowance/testing';
import { baseUnitsToDecimal } from '@voxsol/intents/base-units';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { idOf } from '@/features/allowance/test/lite-node';
import {
  deploy,
  member,
  moneyOf,
  type Deployment,
  type HeldApp,
  type Member,
} from '@/testing/whole-app';
import { APPROVE, check, form, openSend, sheet, sheetWords, toSheet } from './send-page';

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

describe('a payment', () => {
  it('goes from the form to the money having moved', async () => {
    const page = await toSheet({ amount: '1.5' });
    const mummy = person.mummy;
    const short = `${mummy.slice(0, 4)}…${mummy.slice(-4)}`;
    expect(sheetWords(page)).toBe(
      [
        'Check before you approve From your main wallet What will change',
        `You send 1.5 USDC (about ₹135) to Mummy (${short}).`,
        'Network fee: 0.0000056 SOL (about ₹0.08).',
        'This browser has no English voice to read this out, but the words are shown above.',
        'VoxSol checked this transaction on the Solana network itself, from this device.',
        `You send exactly 1.5 USDC To Mummy In short ${short} Full address ${mummy}`,
        'Network fee 0.0000056 SOL',
        "Rupee values are estimates from the prices VoxSol's server gave.",
        'The token amounts are exact.',
        'Good to know The issuer of USDC, Circle, can freeze it in any wallet.',
        "Frozen USDC can't be moved.",
        'During the beta, one transaction can be worth up to ₹10,000.',
        'Approve with your passkey Cancel',
      ].join(' '),
    );
    expect(person.session.asked).toBe(0);
    await page.press(APPROVE);
    await page.reads('1.5 USDC to Mummy. Sent, and final.');
    expect(page.focused()).toBe('1.5 USDC to Mummy. Sent, and final.');
    expect(person.session.asked).toBe(1);
    expect(person.node.sent).toHaveLength(1);
    expect(page.button('Check on Solana Explorer').leads).toBe(
      `https://explorer.solana.com/tx/${idOf(person.node.sent[0] ?? '')}`,
    );
    expect(await moneyOf(person, mummy, 'USDC')).toBe(1_500_000n);
    expect(await moneyOf(person, person.main.address, 'USDC')).toBe(98_500_000n);
  });

  it('is in Activity afterwards, once, with whom it went to and what it was worth', async () => {
    const page = await toSheet({ to: 'Ravi', amount: '2' });
    await page.press(APPROVE);
    await page.reads('Sent, and final.');
    await page.go('Activity');
    await page.reads('To Ravi');
    const words = page.words();
    const row = words.slice(words.indexOf('Sent To Ravi'));
    expect(row).toMatch(
      /^Sent To Ravi Out: 2 USDC · ₹180\.00 then Network fee: 0\.0000056 SOL Sent, and final\. .+ Check on Solana Explorer Refresh$/,
    );
    expect(words.split('Sent To')).toHaveLength(2);
  });

  it('can be typed in rupees, and shows the exact tokens and the rate', async () => {
    const page = await toSheet({ amount: '500', inRupees: true });
    expect(sheetWords(page)).toContain('You send 5.555555 USDC (about ₹500) to Mummy');
    expect(sheetWords(page)).toContain(
      'You send exactly 5.555555 USDC You typed ₹500.00 Rate used 1 USDC = ₹90.00 To Mummy',
    );
    await page.press(APPROVE);
    await page.reads('Sent, and final.');
    expect(await moneyOf(person, person.mummy, 'USDC')).toBe(5_555_555n);
  });

  it('can be SOL, which needs no token account', async () => {
    const before = await moneyOf(person, person.didi, 'SOL');
    const page = await toSheet({ to: 'Didi', token: 'SOL', amount: '0.05' });
    expect(sheetWords(page)).toContain('You send 0.05 SOL (about ₹675) to Didi');
    expect(sheetWords(page)).toContain('Network fee: 0.00000501 SOL (about ₹0.07).');
    expect(sheetWords(page)).not.toContain('Good to know');
    await page.press(APPROVE);
    await page.reads('Sent, and final.');
    expect((await moneyOf(person, person.didi, 'SOL')) - before).toBe(50_000_000n);
  });

  it('says what opening the payee’s account costs, when they have none', async () => {
    const chacha = (await generateKeyPairSigner()).address;
    person.node.svm.airdrop(chacha, lamports(SOL));
    await person.contacts('add', 'Chacha', chacha);
    const page = await toSheet({ to: 'Chacha', amount: '3' });
    expect(sheetWords(page)).toContain(
      "Opening Chacha's USDC account costs 0.00148844 SOL (about ₹20), which stays in Chacha's account.",
    );
    expect(sheetWords(page)).toContain("Opening Chacha's USDC account 0.00148844 SOL");
    const before = await moneyOf(person, person.main.address, 'SOL');
    await page.press(APPROVE);
    await page.reads('Sent, and final.');
    expect(await moneyOf(person, chacha, 'USDC')).toBe(3_000_000n);
    // What was said is what it cost: the fee, and opening the account.
    const after = await moneyOf(person, person.main.address, 'SOL');
    expect(before - after).toBe(5_600n + 1_488_440n);
  });
});

describe('SOL to a wallet nobody has used', () => {
  const inSol = (amount: bigint) => baseUnitsToDecimal(amount, 9);

  it('says what the network asks for when it is too little, and then sends that', async () => {
    const papa = (await generateKeyPairSigner()).address;
    await person.contacts('add', 'Papa', papa);
    const minimum = person.node.svm.minimumBalanceForRentExemption(0n);
    const least = inSol(minimum);
    const page = await openSend();
    await check(page, { to: 'Papa', token: 'SOL', amount: inSol(minimum - 1n) });
    await page.reads(
      `This contact's wallet is new on Solana, and the network won't open it with less than ${least} SOL, so nothing was sent. Send at least ${least} SOL.`,
    );
    expect(await form(page)).toEqual({ to: 'Papa', token: 'SOL', amount: inSol(minimum - 1n) });
    await check(page, { to: 'Papa', token: 'SOL', amount: least });
    await sheet(page);
    await page.press(APPROVE);
    await page.reads(`${least} SOL to Papa. Sent, and final.`);
    expect(await moneyOf(person, papa, 'SOL')).toBe(minimum);
    await page.press('Send another');
    await check(page, { to: 'Papa', token: 'SOL', amount: '0.0001' });
    await sheet(page);
  });
});

describe('who is paid', () => {
  it('is nobody until someone is chosen, when there are several to pay', async () => {
    const page = await openSend();
    expect(await form(page)).toEqual({ to: 'Choose a contact', token: 'USDC', amount: '' });
    await page.type('Amount', '1.5');
    const asked = person.wire.asked.length;
    await page.press('Check the transaction');
    await page.reads('Choose who to pay.');
    expect(person.wire.asked).toHaveLength(asked);
    await page.choose('To', 'Ravi');
    await page.press('Check the transaction');
    await sheet(page);
    expect(sheetWords(page)).toContain('You send 1.5 USDC (about ₹135) to Ravi');
  });

  it('is the only one there is, when there is one', async () => {
    await person.contacts('remove', 'Ravi', person.ravi);
    await person.contacts('remove', 'Didi', person.didi);
    const page = await openSend();
    expect(await form(page)).toMatchObject({ to: 'Mummy' });
  });
});

describe('a payment that is not made', () => {
  it('keeps what was asked for when there is not enough money, so only the amount changes', async () => {
    const page = await openSend();
    await check(page, { amount: '100.5' });
    await page.reads("You don't have enough of this token for this payment.");
    expect(await form(page)).toEqual({ to: 'Mummy', token: 'USDC', amount: '100.5' });
    await page.type('Amount', '99');
    await page.press('Check the transaction');
    await sheet(page);
    expect(sheetWords(page)).toContain('You send 99 USDC (about ₹8,910) to Mummy');
  });

  it('says what the beta allows, and what this one is worth', async () => {
    const page = await openSend();
    await check(page, { to: 'Ravi', token: 'SOL', amount: '1' });
    await page.reads('During the beta, one transaction can be worth up to ₹10,000.');
    expect(page.words()).toContain('This one is worth about ₹13,500.00.');
    expect(await form(page)).toEqual({ to: 'Ravi', token: 'SOL', amount: '1' });
  });

  it('sends nothing when the person cancels, and calls it off on the server', async () => {
    const page = await toSheet({ amount: '500', inRupees: true });
    await page.press('Cancel');
    await page.reads('Cancelled. Nothing was sent.');
    expect(await form(page)).toEqual({ to: 'Mummy', token: 'USDC', amount: '500' });
    expect(page.holds('Amount in')).toBe('Rupees (₹)');
    expect(person.node.sent).toEqual([]);
    expect(person.session.asked).toBe(0);
    await page.go('Activity');
    await page.reads('Nothing here yet.');
  });

  it('starts empty after one that was sent', async () => {
    const page = await toSheet({ to: 'Ravi', amount: '2' });
    await page.press(APPROVE);
    await page.reads('2 USDC to Ravi. Sent, and final.');
    await page.press('Send another');
    expect(await form(page)).toMatchObject({ amount: '' });
  });
});
