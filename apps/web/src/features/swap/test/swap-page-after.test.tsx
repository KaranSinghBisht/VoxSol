// What becomes of a swap once "Approve with your passkey" is pressed: a
// passkey closed or slow, a price that moves, Jupiter going quiet, a page that
// closes in the middle. The real app, site and chain (testing/whole-app.tsx),
// with Jupiter's stand-in on it (testing/jupiter.ts).

import type { TokenSymbol } from '@voxsol/intents/tokens';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { newDevice } from '@/features/allowance/test/browser-world';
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
import { APPROVE, CHECK, form, openSwap, sheet, sheetWords, toSheet } from './swap-page';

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

const TRADE = { from: 'USDC', to: 'SOL', amount: '15' } as const;
const WHAT = '15 USDC to SOL.';
/** What a wallet that starts with 10 SOL and 100 USDC has after it, at the price quoted. */
const DONE = { SOL: 10_099_935_004n, USDC: 85_000_000n };
const UNTOUCHED = { SOL: 10_000_000_000n, USDC: 100_000_000n };

const mine = (token: TokenSymbol) => moneyOf(person, person.main.address, token);
const purse = async () => ({ SOL: await mine('SOL'), USDC: await mine('USDC') });
const posted = (path: RegExp) =>
  person.wire.asked.filter((asked) => asked.startsWith('POST') && path.test(asked));

/** The passkey is refused the next time it is asked for, in the way Privy says it. */
function refuse(type: string, message: string): void {
  person.session.passkey = () => {
    person.session.passkey = () => Promise.resolve();
    return Promise.reject(Object.assign(new Error(message), { type }));
  };
}

/** From here the test says how late it is: before Swap opens, which takes its clock then. */
function ownClock(): void {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
}

/** The person takes 15 seconds over the passkey, and this happens meanwhile. */
function slowly(meanwhile: () => void = () => undefined): void {
  person.session.passkey = () => {
    vi.setSystemTime(Date.now() + 15_000);
    person.node.pass(70n);
    person.session.passkey = () => Promise.resolve();
    meanwhile();
    return Promise.resolve();
  };
}

it('starts from the purse the figures here count from', async () => {
  expect(await purse()).toEqual(UNTOUCHED);
});

describe('the passkey', () => {
  it.each([
    ['closed', 'client_error', 'MFA canceled', 'You closed the passkey prompt'],
    ['wrong', 'missing_or_invalid_mfa', 'no', "Your passkey or code couldn't be verified"],
  ])(
    '%s signs nothing, and the same sheet can be approved again',
    async (_how, type, why, says) => {
      const page = await toSheet(TRADE);
      refuse(type, why);
      await page.press(APPROVE);
      await page.reads(says);
      expect(person.jupiter.executed).toEqual([]);
      expect(posted(/submit/)).toEqual([]);
      await sheet(page);
      await page.press(APPROVE);
      await page.reads(`${WHAT} Swapped, and final.`);
      expect(await purse()).toEqual(DONE);
    },
  );

  it('waiting says so, and cannot be asked for twice', async () => {
    const page = await toSheet(TRADE);
    let give: () => void = () => undefined;
    person.session.passkey = () =>
      new Promise((resolve) => {
        give = resolve;
      });
    await page.press(APPROVE);
    await page.reads('Waiting for your passkey…');
    expect(page.button(APPROVE).off).toBe(true);
    await page.press(APPROVE);
    expect(person.session.asked).toBe(1);
    give();
    await page.reads('Swapped, and final.');
    expect(await purse()).toEqual(DONE);
  });

  it('given late signs a fresh quote as good as the one read, not the old one', async () => {
    ownClock();
    const page = await toSheet(TRADE);
    slowly();
    await page.press(APPROVE);
    await page.reads(`${WHAT} Swapped, and final.`);
    expect(person.jupiter.orders).toHaveLength(2);
    expect(person.jupiter.executed).toHaveLength(1);
    expect(person.session.asked).toBe(1);
    expect(await purse()).toEqual(DONE);
  });

  it('given late signs nothing when the fresh quote is worse, and asks again', async () => {
    ownClock();
    const page = await toSheet(TRADE);
    expect(sheetWords(page)).toContain('receive at least 0.09974023 SOL');
    slowly(() => {
      person.jupiter.below = 40;
    });
    await page.press(APPROVE);
    await page.reads('The fresh quote is worse than the one you read.');
    const sheetNow = sheetWords(page);
    expect(sheetNow).toContain('receive at least 0.099361142 SOL (about ₹1,341).');
    expect(sheetNow).toContain('Read the sheet again before you approve.');
    await sheet(page);
    await page.press(APPROVE);
    await page.reads(`${WHAT} Swapped, and final.`);
    expect(person.session.asked).toBe(2);
    expect(person.jupiter.executed).toHaveLength(1);
    expect(await purse()).toEqual({ SOL: 10_099_555_080n, USDC: 85_000_000n });
  });
});

describe('a price that moves after the quote', () => {
  it('a little gives a little less, never under what the sheet promised', async () => {
    const page = await toSheet(TRADE);
    person.jupiter.market(8);
    await page.press(APPROVE);
    await page.reads(`${WHAT} Swapped, and final.`);
    const after = await purse();
    // 0.09988 SOL, less the fee: under the quote's 0.09996, and over the 0.09974 it promised.
    expect(after).toEqual({ SOL: 10_099_855_035n, USDC: 85_000_000n });
  });

  it('too far, before it is posted: Jupiter does not land it, and nothing leaves', async () => {
    const page = await toSheet(TRADE);
    fakeWaits();
    person.jupiter.market(50);
    await page.press(APPROVE);
    await goesOn(person, page, () => person.jupiter.executed.length === 1);
    person.node.pass(400n);
    await comesTo(person, page, "The swap didn't go through in time. Nothing left your wallet.");
    expect(await purse()).toEqual(UNTOUCHED);
  });

  it('too far, as it lands: it fails, and only the fee is gone', async () => {
    const page = await toSheet(TRADE);
    fakeWaits();
    person.node.meanwhile = () => {
      person.jupiter.market(50);
    };
    await page.press(APPROVE);
    await comesTo(
      person,
      page,
      `${WHAT} The swap failed on the Solana network. Nothing was swapped; if your wallet paid the network fee, that was taken.`,
    );
    expect(await purse()).toEqual({ ...UNTOUCHED, SOL: UNTOUCHED.SOL - 25_000n });
    await page.press('Start again');
    expect(await form(page)).toEqual(TRADE);
    await page.go('Activity');
    await comesTo(person, page, 'Refresh');
    expect(page.words()).toContain(
      'Not swapped Out: 15 USDC · ₹1,350.00 then In: 0.09984007 SOL · ₹1,347.84 then Network fee: 0.000025 SOL The transaction failed on the Solana network. Only the network fee was taken from your wallet.',
    );
  });

  it('too far, and back again: the same swap can be made after one that failed', async () => {
    const page = await toSheet(TRADE);
    fakeWaits();
    person.node.meanwhile = () => {
      person.jupiter.market(50);
    };
    await page.press(APPROVE);
    await comesTo(person, page, 'The swap failed on the Solana network.');
    await page.press('Start again');
    person.node.meanwhile = null;
    person.jupiter.market(0);
    await page.press(CHECK);
    await comesTo(person, page, APPROVE);
    await sheet(page);
    await page.press(APPROVE);
    await comesTo(person, page, 'Swapped, and final.');
    expect((await purse()).USDC).toBe(85_000_000n);
  });
});

describe('Jupiter going quiet', () => {
  it('after it landed the swap: the chain says it is done', async () => {
    person.jupiter.handling = 'silent';
    const page = await toSheet(TRADE);
    await page.press(APPROVE);
    await page.reads(`${WHAT} Swapped, and final.`);
    expect(await purse()).toEqual(DONE);
  });

  it('and never landing it: it is posted once, and proven never to have landed', async () => {
    person.jupiter.handling = 'lost';
    const page = await toSheet(TRADE);
    fakeWaits();
    await page.press(APPROVE);
    await goesOn(person, page, () => person.jupiter.executed.length === 1);
    person.node.pass(400n);
    await comesTo(
      person,
      page,
      `${WHAT} The swap didn't go through in time. Nothing left your wallet.`,
    );
    expect(person.jupiter.executed).toHaveLength(1);
    expect(await purse()).toEqual(UNTOUCHED);
    await page.press('Start again');
    expect(await form(page)).toEqual(TRADE);
  });

  it('and no record that far back: it does not guess', async () => {
    person.jupiter.handling = 'lost';
    const page = await toSheet(TRADE);
    fakeWaits();
    await page.press(APPROVE);
    await goesOn(person, page, () => person.jupiter.executed.length === 1);
    person.node.pass(20_000n);
    await comesTo(person, page, `${WHAT} VoxSol couldn't confirm this swap from this device.`);
    expect(page.words()).toContain('Check your balance and recent activity before you swap again.');
    expect(page.words()).not.toContain('Nothing left your wallet');
    await page.press('Done');
    expect(await form(page)).toMatchObject({ amount: '' });
  });
});

describe('a page closed in the middle', () => {
  it.each([
    ['the wallet pays', false],
    ['Jupiter pays', true],
  ])('after the passkey, when %s: the next one follows it to its end', async (_who, gasless) => {
    person.jupiter.gasless = gasless;
    const page = await toSheet(TRADE);
    person.node.hold = true;
    await page.press(APPROVE);
    await page.until(() => person.node.sent.length === 1);
    await page.leave();
    const later = await openSwap();
    await later.reads('Sent to the network. Waiting for it to be final…');
    expect(later.words()).not.toContain(CHECK);
    person.node.land();
    await later.reads('Swapped, and final.');
    expect((await purse()).USDC).toBe(85_000_000n);
    expect(person.jupiter.executed).toHaveLength(1);
    expect(person.session.asked).toBe(1);
  });
});

describe('a swap signed on another device', () => {
  it.each([
    ['the wallet pays', false],
    ['Jupiter pays', true],
  ])('when %s, is only what the server says of it here', async (_who, gasless) => {
    person.jupiter.gasless = gasless;
    const phone = await toSheet(TRADE);
    person.node.hold = true;
    await phone.press(APPROVE);
    await phone.until(() => person.node.sent.length === 1);
    await phone.reads('Sent to the network. Waiting for it to be final…');
    await phone.leave();
    newDevice();
    const laptop = await openSwap();
    await laptop.reads('Sent to the network. Waiting for it to be final…');
    person.node.land();
    await laptop.reads("VoxSol's server reports that this swap went through.");
    expect(laptop.words()).toContain("This device didn't sign it, so it can't confirm that itself");
    expect(laptop.words()).not.toContain('Swapped, and final.');
    expect(laptop.buttons()).not.toContain('Check on Solana Explorer');
    await laptop.press('Swap again');
    expect(await form(laptop)).toMatchObject({ amount: '' });
    expect((await purse()).USDC).toBe(85_000_000n);
  });
});

describe('a swap left waiting in another tab', () => {
  async function twoTabs() {
    const first = await toSheet(TRADE);
    person.node.pass(5n);
    const second = await openSwap();
    await second.reads('You have a swap waiting: 15 USDC for SOL.');
    return { first, second };
  }

  it('can be reviewed here, is quoted again, and goes once', async () => {
    const { first, second } = await twoTabs();
    await second.press('Review');
    await sheet(second);
    expect(sheetWords(second)).toContain('You swap 15 USDC (about ₹1,350) on Jupiter Ultra');
    await second.press(APPROVE);
    await second.reads(`${WHAT} Swapped, and final.`);
    await first.press(APPROVE);
    await first.reads('Swapped, and final.');
    expect(person.jupiter.executed).toHaveLength(1);
    expect(await purse()).toEqual(DONE);
  });

  it('can be called off here', async () => {
    const { first, second } = await twoTabs();
    await second.press('Cancel');
    await second.reads('Cancelled. Nothing was swapped.');
    fakeWaits();
    await first.press(APPROVE);
    await comesTo(person, first, 'VoxSol is checking on the Solana network, from this device');
    expect(person.jupiter.executed).toEqual([]);
    person.node.pass(400n);
    await comesTo(person, first, 'Nothing left your wallet.');
    expect(await purse()).toEqual(UNTOUCHED);
  });
});

describe('Activity, before the server has recorded the swap', () => {
  /** Once a swap is out, the server's own reads of how it stands fail: it can record nothing yet. */
  function serverCannotSettle() {
    const answers = globalThis.fetch;
    vi.stubGlobal('fetch', (input: string | URL, init?: RequestInit) => {
      const toServersNode = input.toString().startsWith('https://mainnet.helius-rpc.com/');
      const asked = typeof init?.body === 'string' ? init.body : '';
      const out = person.jupiter.executed.length > 0;
      if (out && toServersNode && /getSignatureStatuses|getBlockHeight|getEpochInfo/.test(asked)) {
        return Promise.resolve(new Response('no', { status: 500 }));
      }
      return answers(input, init);
    });
  }

  it.each([
    ['the wallet pays', false],
    ['Jupiter pays', true],
  ])('calls it a swap, not money that left, when %s', async (_who, gasless) => {
    person.jupiter.gasless = gasless;
    serverCannotSettle();
    const page = await toSheet(TRADE);
    await page.press(APPROVE);
    await page.reads(`${WHAT} Swapped, and final.`);
    await page.go('Activity');
    await page.reads('Swapped Out: 15 USDC In: 0.099960004 SOL');
    expect(page.words()).toContain('Swapped, and final.');
    expect(page.words()).not.toContain('Left your wallet');
    expect(page.words().includes('Network fee: 0.000025 SOL')).toBe(!gasless);
  });
});
