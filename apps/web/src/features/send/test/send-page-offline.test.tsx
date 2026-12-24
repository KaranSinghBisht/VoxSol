// Send on a bad connection: at each step a question to VoxSol's server is lost
// on its way there, or its answer on the way back. The money moves once or not
// at all, and the page says which. The real app, site and chain
// (testing/whole-app.tsx).

import { listOpenProposals } from '@voxsol/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeWaits } from '@/features/allowance/test/waits';
import {
  comesTo,
  deploy,
  goesOn,
  member,
  moneyOf,
  type Deployment,
  type HeldApp,
  type Member,
} from '@/testing/whole-app';
import { APPROVE, check, form, openSend, sheet, toSheet } from './send-page';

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

const PLAN = /^POST \/api\/sends$/;
const FRESH = /\/transaction$/;
const SUBMIT = /\/submit$/;
const STATUS = /^GET \/api\/sends\/[0-9a-f-]+$/;
const UNREACHABLE = "Couldn't reach VoxSol. Please try again.";
const received = () => moneyOf(person, person.mummy, 'USDC');
const asked = (path: RegExp) => person.wire.asked.filter((each) => path.test(each)).length;

/** The sends the server has waiting for this person. */
const waiting = async () => {
  const open = await listOpenProposals(deployment.database.app, person.user.id);
  return open.filter((each) => each.status === 'pending');
};

/** The connection loses these from now on, `times` times or for good. */
function lose(which: 'question' | 'answer', path: RegExp, times = Infinity): void {
  let left = times;
  person.wire.loses = (request) => {
    if (!path.test(request) || left <= 0) return null;
    left -= 1;
    return which;
  };
}

describe('the plan', () => {
  it('whose first question is lost is asked for again by the page itself', async () => {
    lose('question', PLAN, 1);
    await toSheet({ amount: '1.5' });
    expect(asked(PLAN)).toBe(2);
  });

  it('whose answer is lost is not made twice: the server gives the same one again', async () => {
    lose('answer', PLAN, 1);
    await toSheet({ amount: '1.5' });
    expect(asked(PLAN)).toBe(2);
    expect(await waiting()).toHaveLength(1);
  });

  it.each(['question', 'answer'] as const)(
    'whose %s keeps being lost: nothing was sent, and the same press works once the connection is back',
    async (which) => {
      lose(which, PLAN);
      const page = await openSend();
      await check(page, { amount: '1.5' });
      await page.reads(UNREACHABLE);
      expect(await form(page)).toEqual({ to: 'Mummy', token: 'USDC', amount: '1.5' });
      expect(person.session.asked).toBe(0);
      person.wire.loses = null;
      await page.press('Check the transaction');
      await sheet(page);
      await page.press(APPROVE);
      await page.reads('1.5 USDC to Mummy. Sent, and final.');
      expect(await received()).toBe(1_500_000n);
    },
  );

  it('whose answer was lost three times over leaves nothing in the way', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    lose('answer', PLAN);
    const page = await openSend();
    for (let press = 1; press <= 3; press += 1) {
      await check(page, { amount: '1.5' });
      await page.until(() => asked(PLAN) === 2 * press && page.words().includes(UNREACHABLE));
      vi.setSystemTime(Date.now() + 61_000);
    }
    person.wire.loses = null;
    expect(await waiting()).toHaveLength(3);
    await form(page);
    // The server takes no fourth, and the page shows one of the three to call off.
    await page.press('Check the transaction');
    await page.reads("A send of 1.5 USDC is waiting that wasn't started on this device");
    await page.press('Cancel it');
    await page.reads('Cancelled. Nothing was sent.');
    expect(await form(page)).toEqual({ to: 'Mummy', token: 'USDC', amount: '1.5' });
    await page.press('Check the transaction');
    await sheet(page);
    await page.press(APPROVE);
    await page.reads('1.5 USDC to Mummy. Sent, and final.');
    expect(await received()).toBe(1_500_000n);
  });
});

describe('the signed payment', () => {
  it('that never got to the server is posted again, and goes once', async () => {
    const page = await toSheet({ amount: '1.5' });
    fakeWaits();
    lose('question', SUBMIT, 1);
    await page.press(APPROVE);
    await comesTo(person, page, 'Sent, and final.');
    expect(asked(SUBMIT)).toBe(2);
    expect(person.session.asked).toBe(1);
    expect(person.node.sent).toHaveLength(1);
    expect(await received()).toBe(1_500_000n);
  });

  it('that got there, though the page never heard: the chain says it went, once', async () => {
    const page = await toSheet({ amount: '1.5' });
    fakeWaits();
    lose('answer', SUBMIT);
    await page.press(APPROVE);
    await comesTo(person, page, 'Sent, and final.');
    expect(person.node.sent).toHaveLength(1);
    expect(await received()).toBe(1_500_000n);
  });

  it('that can never get there is called off, and only then may be made again', async () => {
    const page = await toSheet({ amount: '1.5' });
    fakeWaits();
    lose('question', SUBMIT);
    await page.press(APPROVE);
    await goesOn(person, page, () => person.wire.asked.some((each) => each.endsWith('/cancel')));
    expect(page.words()).not.toContain('Nothing left your wallet');
    expect(asked(SUBMIT)).toBe(3);
    person.node.pass(400n);
    await comesTo(person, page, 'Nothing left your wallet.');
    expect(person.node.sent).toEqual([]);
    person.wire.loses = null;
    await page.press('Start again');
    expect(await form(page)).toEqual({ to: 'Mummy', token: 'USDC', amount: '1.5' });
    await page.press('Check the transaction');
    await sheet(page);
    await page.press(APPROVE);
    await comesTo(person, page, 'Sent, and final.');
    expect(await received()).toBe(1_500_000n);
  });
});

describe('the fresh copy after a slow passkey', () => {
  it.each(['question', 'answer'] as const)('whose %s is lost: nothing is sent', async (which) => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    const page = await toSheet({ amount: '1.5' });
    lose(which, FRESH);
    person.session.passkey = () => {
      vi.setSystemTime(Date.now() + 15_000);
      person.node.pass(70n);
      return Promise.resolve();
    };
    await page.press(APPROVE);
    await page.reads(UNREACHABLE);
    expect(person.node.sent).toEqual([]);
    expect(await received()).toBe(0n);
    expect(await form(page)).toEqual({ to: 'Mummy', token: 'USDC', amount: '1.5' });
  });
});

describe('a server that never hears how a payment ended', () => {
  // This device's own reading of the chain says it is over. Only the server's record is behind.
  it('still lets the next one go, after one that went through', async () => {
    const page = await toSheet({ amount: '1.5' });
    lose('question', STATUS);
    await page.press(APPROVE);
    await page.reads('Sent, and final.');
    await page.press('Send another');
    await check(page, { amount: '2' });
    await sheet(page);
    await page.press(APPROVE);
    await page.reads('2 USDC to Mummy. Sent, and final.');
    expect(await received()).toBe(3_500_000n);
  });

  it('still lets it be made again, after one that never landed', async () => {
    const page = await toSheet({ amount: '1.5' });
    fakeWaits();
    person.node.hold = true;
    lose('question', STATUS);
    await page.press(APPROVE);
    await goesOn(person, page, () => person.node.sent.length === 1);
    person.node.pass(400n);
    await comesTo(person, page, 'Nothing left your wallet.');
    person.node.hold = false;
    await page.press('Start again');
    await form(page);
    await page.press('Check the transaction');
    await sheet(page);
    await page.press(APPROVE);
    await comesTo(person, page, 'Sent, and final.');
    expect(await received()).toBe(1_500_000n);
  });
});
