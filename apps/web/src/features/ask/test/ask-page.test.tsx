// Ask on Home, as a person uses it: a question, a payment and a swap, and words
// only the language model can read. The real app, site and chain, with the model
// stood in for (testing/whole-app.tsx). The allowance's side of Ask is in
// features/allowance/test/whole-allowance.test.tsx.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { APPROVE, form, sheet, sheetWords } from '@/features/send/test/send-page';
import type { Page } from '@/testing/open-page';
import {
  deploy,
  member,
  moneyOf,
  openApp,
  type Deployment,
  type HeldApp,
  type Member,
} from '@/testing/whole-app';
import { SARVAM_CHAT_URL } from '../server/ask-model';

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

const PAY = 'Pay from my main wallet';
const PLANS = ['POST /api/sends', 'POST /api/swaps'];
const plans = () => person.wire.asked.filter((each) => PLANS.includes(each));

/** Opens Home with the balances and the contacts there, and asks. */
async function ask(words: string): Promise<Page> {
  const page = await openApp();
  await page.reads('Total value');
  await askAgain(page, words);
  return page;
}

async function askAgain(page: Page, words: string): Promise<void> {
  await page.until(() => person.wire.asking === 0);
  await page.type('Ask VoxSol', words);
  await page.press('Ask');
}

/** The main wallet's button waits until the allowance has been looked at. */
async function pressWhenThere(page: Page, button: string): Promise<void> {
  await page.until(() => page.buttons().includes(button));
  await page.press(button);
}

describe('a question', () => {
  it('about a price or a balance is answered from what is on the screen', async () => {
    const page = await ask('what is the price of SOL');
    await page.reads('The price of SOL. ₹13,500.00');
    await askAgain(page, 'how much usdc do I have');
    await page.reads('100 USDC');
    expect(person.wire.asked).not.toContain('POST /api/ask/read');
    expect(plans()).toEqual([]);
  });
});

describe('a payment', () => {
  it('goes to Send with its check started, once, and moves on the passkey alone', async () => {
    const page = await ask('send 2 usdc to mummy');
    await pressWhenThere(page, PAY);
    await sheet(page);
    expect(plans()).toEqual(['POST /api/sends']);
    expect(sheetWords(page)).toContain('From your main wallet');
    expect(sheetWords(page)).toContain(person.mummy);
    expect(person.session.asked).toBe(0);
    await page.press(APPROVE);
    await page.reads('2 USDC to Mummy. Sent, and final.');
    expect(await moneyOf(person, person.mummy, 'USDC')).toBe(2_000_000n);
    await page.press('Home');
    await page.press('Send');
    await page.reads('Sent, and final.');
    await page.press('Send another');
    expect((await form(page)).amount).toBe('');
    expect(plans()).toEqual(['POST /api/sends']);
  });

  it('that is cancelled starts no second time by itself', async () => {
    const page = await ask('send 2 usdc to mummy');
    await pressWhenThere(page, PAY);
    await sheet(page);
    await page.press('Cancel');
    await page.reads('Cancelled');
    await page.press('Home');
    await page.press('Send');
    await page.press('Contacts');
    await page.press('Send');
    await page.until(() => person.wire.asking === 0);
    expect(page.buttons()).not.toContain(APPROVE);
    expect(plans()).toEqual(['POST /api/sends']);
  });

  it.each([
    ['somebody who is not saved', 'send 2 usdc to Rahul', "That name isn't in your contacts."],
    ['no amount', 'send usdc to mummy', 'How much? Please say an amount.'],
    [
      'an address in place of a name',
      'send 2 usdc to 9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM',
      "VoxSol can't do that yet.",
    ],
  ])('for %s is not prepared, and says why', async (_what, words, why) => {
    const page = await ask(words);
    await page.until(() => person.wire.asking === 0);
    expect(page.words()).toContain(why);
    expect(page.buttons()).not.toContain(PAY);
    expect(plans()).toEqual([]);
  });
});

describe('a name that only sounds like a contact', () => {
  it.each([
    ['in Hindi letters', 'मम्मी को 2 USDC भेजो', 'मम्मी'],
    ['with another spelling', 'send 2 usdc to Mummie', 'Mummie'],
  ])(
    '%s is asked about, and the yes puts the saved name in the box',
    async (_what, words, said) => {
      const page = await ask(words);
      await page.reads('Did you mean this?');
      expect(page.words()).toContain(
        `Send 2 USDC to Mummy. “${said}” sounds like your contact Mummy. Nothing has moved.`,
      );
      expect(page.words()).not.toContain('An AI model read this.');
      expect(page.buttons()).not.toContain(PAY);
      expect(plans()).toEqual([]);
      await page.press("Yes, that's it");
      expect(page.holds('Ask VoxSol')).toBe('send 2 USDC to Mummy');
      await pressWhenThere(page, PAY);
      await sheet(page);
      expect(sheetWords(page)).toContain(person.mummy);
      expect(person.wire.asked).not.toContain('POST /api/ask/read');
    },
  );

  it('prepares nothing after a no', async () => {
    const page = await ask('मम्मी को 2 USDC भेजो');
    await page.reads('Did you mean this?');
    await page.press('No');
    expect(page.words()).not.toContain('Did you mean this?');
    expect(page.buttons()).not.toContain(PAY);
    expect(plans()).toEqual([]);
  });
});

describe('a swap', () => {
  it('goes to Swap with its check started, and moves on the passkey alone', async () => {
    const page = await ask('swap 15 usdc to usdt');
    await pressWhenThere(page, 'Swap from my main wallet');
    await sheet(page);
    expect(plans()).toEqual(['POST /api/swaps']);
    expect(sheetWords(page)).toContain('From your main wallet');
    await page.press(APPROVE);
    await page.reads('15 USDC to USDT. Swapped, and final.');
    expect(await moneyOf(person, person.main.address, 'USDC')).toBe(85_000_000n);
  });
});

describe('words only the model can read', () => {
  const FREE = 'shoot mummy half a dollar of usdc';
  const HALF = {
    type: 'send',
    contact: 'Mummy',
    token: 'USDC',
    amount: { value: '0.5', unit: 'usd' },
  };
  let heard: string[] = [];

  /** The model, on, and calling back with this. */
  function model(intent: unknown): void {
    heard = [];
    vi.stubEnv('ASK_MODEL_ENABLED', '1');
    vi.stubEnv('SARVAM_API_KEY', 'made-up-sarvam-key-0000000000000000');
    person.wire.service = (url, init) => {
      if (url !== SARVAM_CHAT_URL) return null;
      heard.push(typeof init?.body === 'string' ? init.body : 'not text');
      const call = { function: { name: 'reading', arguments: JSON.stringify(intent) } };
      const choices = [{ message: { tool_calls: [call] } }];
      return Response.json({ choices, usage: { total_tokens: 2_400 } });
    };
  }

  it('are asked about first, and only the yes prepares anything', async () => {
    model(HALF);
    const page = await ask(FREE);
    await page.reads('Did you mean this?');
    expect(page.words()).toContain('An AI model read this. Nothing has moved.');
    expect(page.buttons()).not.toContain(PAY);
    expect(heard).toHaveLength(1);
    expect(heard[0]).not.toContain(person.mummy);
    expect(heard[0]).not.toContain('Ravi');
    await page.press("Yes, that's it");
    await pressWhenThere(page, PAY);
    await sheet(page);
    await page.press(APPROVE);
    await page.reads('0.5 USDC to Mummy. Sent, and final.');
    expect(await moneyOf(person, person.mummy, 'USDC')).toBe(500_000n);
  });

  it('prepare nothing after a no', async () => {
    model(HALF);
    const page = await ask(FREE);
    await page.reads('Did you mean this?');
    await page.press('No');
    expect(page.words()).not.toContain('Did you mean this?');
    expect(plans()).toEqual([]);
  });

  it.each([
    ['somebody else', { ...HALF, contact: 'Ravi' }],
    ['a made-up name', { ...HALF, contact: 'Rahul' }],
    ['an address', { ...HALF, contact: '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM' }],
    ['another token', { ...HALF, token: 'BONK' }],
    ['nonsense', { hello: 'there' }],
  ])('are not taken when the model answers with %s', async (_what, intent) => {
    model(intent);
    const page = await ask(FREE);
    await page.until(() => heard.length === 1 && person.wire.asking === 0);
    expect(page.words()).not.toContain('Did you mean this?');
    expect(page.buttons()).not.toContain(PAY);
    expect(plans()).toEqual([]);
  });

  it('are not taken either when VoxSol’s own server makes the suggestion up', async () => {
    model(HALF);
    person.wire.lie = (asked, said) =>
      asked === 'POST /api/ask/read' ? { reading: { ...HALF, contact: 'Ravi' } } : said;
    const page = await ask(FREE);
    await page.until(() => heard.length === 1 && person.wire.asking === 0);
    expect(page.words()).not.toContain('Did you mean this?');
    expect(plans()).toEqual([]);
  });

  it('get the rules’ own answer when the model is off or gives none', async () => {
    const page = await ask(FREE);
    await page.until(() => person.wire.asking === 0);
    expect(page.words()).toContain("Sorry, that wasn't clear. Please say it again.");
    expect(page.words()).not.toContain('Did you mean this?');
  });
});
