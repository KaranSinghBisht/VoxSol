// Swap on a bad connection: at each step a question to VoxSol's server is lost
// on its way there, or its answer on the way back. The swap is made once or not
// at all, and the page says which. The real app, site and chain
// (testing/whole-app.tsx), with Jupiter's stand-in on it.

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
import { APPROVE, check, CHECK, form, openSwap, sheet, toSheet } from './swap-page';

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

const PLAN = /^POST \/api\/swaps$/;
const FRESH = /\/transaction$/;
const SUBMIT = /\/submit$/;
const STATUS = /^GET \/api\/swaps\/[0-9a-f-]+$/;
const TRADE = { from: 'USDC', to: 'USDT', amount: '15' } as const;
const UNREACHABLE = "VoxSol didn't answer. Nothing was swapped. Please try again in a minute.";
const usdc = () => moneyOf(person, person.main.address, 'USDC');
const asked = (path: RegExp) => person.wire.asked.filter((each) => path.test(each)).length;

/** The swaps the server has waiting for this person. */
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

describe('the quote', () => {
  it.each(['question', 'answer'] as const)(
    'whose %s keeps being lost: nothing was swapped, and the same press works once the connection is back',
    async (which) => {
      lose(which, PLAN);
      const page = await openSwap();
      await check(page, TRADE);
      await page.reads(UNREACHABLE);
      expect(await form(page)).toEqual(TRADE);
      expect(person.session.asked).toBe(0);
      person.wire.loses = null;
      await page.press(CHECK);
      await sheet(page);
      await page.press(APPROVE);
      await page.reads('15 USDC to USDT. Swapped, and final.');
      expect(await usdc()).toBe(85_000_000n);
    },
  );

  it('whose answer was lost three times over leaves nothing in the way', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    lose('answer', PLAN);
    const page = await openSwap();
    for (let press = 1; press <= 3; press += 1) {
      await check(page, TRADE);
      await page.until(() => asked(PLAN) === 2 * press && page.words().includes(UNREACHABLE));
      vi.setSystemTime(Date.now() + 61_000);
    }
    person.wire.loses = null;
    expect(await waiting()).toHaveLength(3);
    await form(page);
    await page.press(CHECK);
    await page.reads('You have a swap waiting from another device: 15 USDC for USDT.');
    await page.press('Cancel');
    await page.reads('Cancelled. Nothing was swapped.');
    expect(await form(page)).toEqual(TRADE);
    await page.press(CHECK);
    await sheet(page);
    await page.press(APPROVE);
    await page.reads('15 USDC to USDT. Swapped, and final.');
    expect(await usdc()).toBe(85_000_000n);
  });
});

describe.each([
  ['the wallet pays the fee', false],
  ['Jupiter pays the fee', true],
])('the signed swap, when %s', (_who, gasless) => {
  beforeEach(() => {
    person.jupiter.gasless = gasless;
  });

  it('that never got to the server is posted again, and made once', async () => {
    const page = await toSheet(TRADE);
    fakeWaits();
    lose('question', SUBMIT, 1);
    await page.press(APPROVE);
    await comesTo(person, page, 'Swapped, and final.');
    expect(asked(SUBMIT)).toBe(2);
    expect(person.session.asked).toBe(1);
    expect(person.jupiter.executed).toHaveLength(1);
    expect(await usdc()).toBe(85_000_000n);
  });

  it('that got there, though the page never heard: the chain says it was made, once', async () => {
    const page = await toSheet(TRADE);
    fakeWaits();
    lose('answer', SUBMIT);
    await page.press(APPROVE);
    await comesTo(person, page, 'Swapped, and final.');
    expect(person.jupiter.executed).toHaveLength(1);
    expect(await usdc()).toBe(85_000_000n);
  });

  it('whose end the server never hears of still lets the next one go', async () => {
    const page = await toSheet(TRADE);
    lose('question', STATUS);
    await page.press(APPROVE);
    await page.reads('Swapped, and final.');
    await page.press('Swap again');
    await check(page, { ...TRADE, amount: '20' });
    await sheet(page);
    await page.press(APPROVE);
    await page.reads('20 USDC to USDT. Swapped, and final.');
    expect(await usdc()).toBe(65_000_000n);
  });
});

describe('a signed swap that can never get to the server', () => {
  /** Posted three times, then called off, which the server does hear. */
  async function calledOff() {
    const page = await toSheet(TRADE);
    fakeWaits();
    lose('question', SUBMIT);
    await page.press(APPROVE);
    await goesOn(person, page, () => person.wire.asked.some((each) => each.endsWith('/cancel')));
    expect(asked(SUBMIT)).toBe(3);
    expect(page.words()).not.toContain('Nothing left your wallet');
    person.node.pass(400n);
    return page;
  }

  it('is proven never to have landed when the wallet pays, and may be made again', async () => {
    const page = await calledOff();
    await comesTo(person, page, 'Nothing left your wallet.');
    expect(person.jupiter.executed).toEqual([]);
    person.wire.loses = null;
    await page.press('Start again');
    expect(await form(page)).toEqual(TRADE);
    await page.press(CHECK);
    await goesOn(person, page, () => page.buttons().includes(APPROVE));
    await page.press(APPROVE);
    await comesTo(person, page, 'Swapped, and final.');
    expect(await usdc()).toBe(85_000_000n);
  });

  it('is not guessed about when Jupiter pays: no device can prove that yet', async () => {
    person.jupiter.gasless = true;
    const page = await calledOff();
    await comesTo(person, page, "VoxSol couldn't confirm this swap from this device.");
    expect(page.words()).toContain('Check your balance and recent activity before you swap again.');
    expect(page.words()).not.toContain('Nothing left your wallet');
    expect(person.jupiter.executed).toEqual([]);
    expect(await usdc()).toBe(100_000_000n);
  });
});

describe('the fresh quote after a slow passkey', () => {
  it.each(['question', 'answer'] as const)(
    'whose %s is lost: nothing is swapped',
    async (which) => {
      vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
      const page = await toSheet(TRADE);
      lose(which, FRESH);
      person.session.passkey = () => {
        vi.setSystemTime(Date.now() + 15_000);
        person.node.pass(70n);
        return Promise.resolve();
      };
      await page.press(APPROVE);
      await page.reads(UNREACHABLE);
      expect(person.jupiter.executed).toEqual([]);
      expect(await usdc()).toBe(100_000_000n);
      expect(await form(page)).toEqual(TRADE);
    },
  );
});
