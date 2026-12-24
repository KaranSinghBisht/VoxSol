// What Claude asks for, paid by the AI allowance: one tap, one payment, Claude
// is told, and nothing on the screen offers the same payment again. A request
// taken back, or lost on the way, moves nothing. The real app, its routes and
// Claude's, a real Postgres and the real Swig program (testing/whole-app.tsx,
// testing/claude.tsx).

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { asksToPay, connectedClaude, standing, type Claude } from '@/testing/claude';
import type { Page } from '@/testing/open-page';
import {
  comesTo,
  deploy,
  goesOn,
  member,
  moneyOf,
  openApp,
  type Deployment,
  type HeldApp,
  type Member,
} from '@/testing/whole-app';
import { SECOND, toFirstApproval } from './setup-page';
import { fakeWaits } from './waits';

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

const ONE = { amount: { value: '1', unit: 'token' } } as const;
const TO_MUMMY = 'Claude asks: send 1 USDC to Mummy';
const NOTE = 'Claude asked for this. Check it before you continue.';
const OVER = 'This request no longer stands.';
const FROM_AI = 'Pay from the AI allowance';
const PAID = '1 USDC to Mummy. Solana has confirmed it.';
const FAILED = 'That did not go through. Nothing was sent from the allowance.';

let deployment: Deployment;
let person: Member;
let claude: Claude;
let page: Page;
beforeAll(async () => {
  deployment = await deploy(held);
});
afterAll(() => deployment.database.stop());

const pressable = (button: string) => page.buttons().includes(button) && !page.button(button).off;
const mummys = () => moneyOf(person, person.mummy, 'USDC');
const says = (words: string) => comesTo(person, page, words);

/** Presses a button once it is there and can be pressed. */
async function tap(button: string): Promise<void> {
  await goesOn(person, page, () => pressable(button));
  await page.press(button);
}

/** Sets up an allowance that may pay Mummy, on Home. */
async function setUp(): Promise<void> {
  page = await openApp();
  await page.reads('Total value');
  await toFirstApproval(person, page);
  await page.until(() => pressable('Approve'));
  await page.press('Approve');
  await page.reads(SECOND);
  await page.until(() => pressable('Approve'));
  await page.press('Approve');
  await page.reads('The allowance is set up.');
  await page.leave();
}

/** Home, with an allowance for Mummy, and Claude asking for 1 USDC to them. */
beforeEach(async () => {
  person = await member(held, deployment);
  claude = await connectedClaude();
  await setUp();
  await asksToPay(claude, 'Mummy', ONE);
  fakeWaits();
  page = await openApp();
  await says(TO_MUMMY);
});

/** Reviews the request and opens the allowance's own sheet for it. */
async function toSheet(): Promise<void> {
  await page.press(`Review ${TO_MUMMY}`);
  await tap(FROM_AI);
  await says('From your AI allowance');
  await goesOn(person, page, () => pressable('Approve'));
}

const looks = () => person.wire.asked.filter((each) => each === 'GET /api/agent').length;

/** Lets VoxSol ask again what is waiting, as it does every ten seconds. */
async function looksAgain(): Promise<void> {
  const before = looks();
  await goesOn(person, page, () => looks() > before && person.wire.asking === 0);
}

/** Nothing on the form could pay for the same thing a second time. */
function offersNothing(): void {
  const paying = [FROM_AI, 'Pay from my main wallet', 'Check the transaction'];
  expect(page.buttons().filter((button) => paying.includes(button))).toEqual([]);
}

describe('a request paid by the AI allowance', () => {
  it('takes one tap and no passkey, and is never offered again', async () => {
    await toSheet();
    expect(page.words()).toContain(NOTE);
    expect(page.words()).toContain('You send 1 USDC (about ₹90) to Mummy');
    expect(await standing(claude)).toBe('waiting');
    await page.press('Approve');
    await says(PAID);
    expect(await standing(claude)).toBe('Paid from the AI allowance.');
    const { fields } = await claude.uses('get_activity');
    expect(fields.summary).toContain('Payments from the AI allowance are not listed here.');
    expect(await mummys()).toBe(1_000_000n);
    expect(await moneyOf(person, person.main.address, 'USDC')).toBe(95_000_000n);
    // Both of those were for setting the allowance up.
    expect(person.session.asked).toBe(2);

    await looksAgain();
    await looksAgain();
    expect(page.words()).toContain(PAID);
    expect(page.words()).not.toMatch(/Claude asked|This request/);
    offersNothing();
    await page.go('Home');
    await says('Total value');
    expect(page.words()).not.toContain('Claude asks');
    await page.go('Send');
    await says('Check the transaction');
    expect(page.holds('Amount')).toBe('');
    expect(page.words()).not.toMatch(/Claude asked|This request/);
  });

  it('is gone from Home, and Claude hears of it, though they left right after the tap', async () => {
    await toSheet();
    person.node.hold = true;
    // Nor can Home ask the server just now: it knows this from the payment itself.
    person.wire.loses = (asked) => (asked === 'GET /api/agent' ? 'question' : null);
    await page.press('Approve');
    await says('Sent. Waiting for Solana to confirm');
    await page.go('Home');
    await says('Total value');
    expect(page.words()).not.toContain('Claude asks');
    expect(await standing(claude)).toBe('Opened in VoxSol.');
    person.node.hold = false;
    person.node.land();
    await page.leave();
    expect(await standing(claude)).toBe('Paid from the AI allowance.');
    expect(await mummys()).toBe(1_000_000n);
  });

  it('moves nothing once Claude has taken it back, and says why', async () => {
    await toSheet();
    const { fields } = await claude.uses('get_approval_status');
    const [asked] = fields.requests as readonly { readonly id: string }[];
    await claude.uses('cancel_request', { id: asked?.id });
    await page.press('Approve');
    await says(OVER);
    await looksAgain();
    expect(page.words()).toContain('Nothing was sent.');
    expect(page.words()).toContain(OVER);
    expect(await mummys()).toBe(0n);
    expect(await standing(claude)).toBe('cancelled');
  });
});

describe('a request on a bad connection', () => {
  /** Approves it while the word about who may pay it is lost, and waits until the payment is dead. */
  async function loses(what: 'question' | 'answer'): Promise<void> {
    await toSheet();
    person.wire.loses = (asked) => (asked === 'POST /api/allowance/claim' ? what : null);
    await page.press('Approve');
    await says('Waiting for Solana to confirm');
    person.wire.loses = null;
    person.node.pass(400n);
    await says(FAILED);
    expect(await mummys()).toBe(0n);
  }

  it('is still theirs to pay, once, when VoxSol never heard of the first try', async () => {
    await loses('question');
    expect(await standing(claude)).toBe('waiting');
    expect(page.words()).toContain(NOTE);
    await tap(FROM_AI);
    await says('From your AI allowance');
    await tap('Approve');
    await says(PAID);
    expect(await mummys()).toBe(1_000_000n);
    expect(await standing(claude)).toBe('Paid from the AI allowance.');
  });

  it('is over when VoxSol heard but could not say so, and nothing moved', async () => {
    await loses('answer');
    expect(await standing(claude)).toBe('Opened in VoxSol.');
    expect(page.words()).toContain(OVER);
    expect(page.words()).not.toContain('carry on with it yourself');
  });
});
