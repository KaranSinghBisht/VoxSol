// What becomes of a payment once "Approve with your passkey" is pressed: a
// passkey closed or slow, a network that drops, fails or stalls, a page that
// closes in the middle. The real app, site and chain (testing/whole-app.tsx).

import { findAllowanceTokenAccount } from '@voxsol/allowance';
import { setTokenAccount, USDC } from '@voxsol/allowance/testing';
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
import { APPROVE, form, openSend, sheet, sheetWords, toSheet } from './send-page';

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

const MUMMYS = '1.5 USDC to Mummy.';
const received = () => moneyOf(person, person.mummy, 'USDC');
const posted = (path: RegExp) =>
  person.wire.asked.filter((asked) => asked.startsWith('POST') && path.test(asked));

/** The passkey is refused the next time it is asked for, in the way Privy says it. */
function refuse(type: string, message: string): void {
  person.session.passkey = () => {
    person.session.passkey = () => Promise.resolve();
    return Promise.reject(Object.assign(new Error(message), { type }));
  };
}

describe('the passkey', () => {
  it.each([
    ['closed', 'client_error', 'MFA canceled', 'You closed the passkey prompt'],
    ['wrong', 'missing_or_invalid_mfa', 'no', "Your passkey or code couldn't be verified"],
  ])(
    '%s signs nothing, and the same sheet can be approved again',
    async (_how, type, why, says) => {
      const page = await toSheet({ amount: '1.5' });
      const before = sheetWords(page);
      refuse(type, why);
      await page.press(APPROVE);
      await page.reads(says);
      expect(person.node.sent).toEqual([]);
      expect(posted(/submit/)).toEqual([]);
      await sheet(page);
      expect(sheetWords(page)).toContain(before.slice(0, before.indexOf('Approve with')).trim());
      await page.press(APPROVE);
      await page.reads(`${MUMMYS} Sent, and final.`);
      expect(await received()).toBe(1_500_000n);
    },
  );

  it('waiting says so, and cannot be asked for twice', async () => {
    const page = await toSheet({ amount: '1.5' });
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
    await page.reads('Sent, and final.');
    expect(await received()).toBe(1_500_000n);
  });

  it('given late signs a fresh copy of the same payment, not the old one', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
    const page = await toSheet({ amount: '1.5' });
    person.session.passkey = () => {
      vi.setSystemTime(Date.now() + 15_000);
      person.node.pass(70n);
      return Promise.resolve();
    };
    await page.press(APPROVE);
    await page.reads('Sent, and final.');
    expect(posted(/\/transaction$/)).toHaveLength(1);
    expect(person.session.asked).toBe(1);
    expect(person.node.sent).toHaveLength(1);
    expect(await received()).toBe(1_500_000n);
  });
});

describe('the network', () => {
  it('that drops it: nothing left, and the same payment is back in the form', async () => {
    const page = await toSheet({ amount: '1.5' });
    fakeWaits();
    person.node.hold = true;
    await page.press(APPROVE);
    await goesOn(person, page, () => person.node.sent.length === 1);
    await comesTo(person, page, 'Sent to the network. Waiting for it to be final…');
    person.node.pass(400n);
    await comesTo(
      person,
      page,
      `${MUMMYS} The transaction didn't go through in time. Nothing left your wallet.`,
    );
    expect(await received()).toBe(0n);
    await page.press('Start again');
    expect(await form(page)).toEqual({ to: 'Mummy', token: 'USDC', amount: '1.5' });
    person.node.hold = false;
    await page.press('Check the transaction');
    await sheet(page);
    await page.press(APPROVE);
    await comesTo(person, page, 'Sent, and final.');
    expect(await received()).toBe(1_500_000n);
  });

  it('that runs it and it fails: only the fee is gone, and Activity says so', async () => {
    const page = await toSheet({ amount: '1.5' });
    fakeWaits();
    const usdc = await findAllowanceTokenAccount(person.main.address, USDC);
    // The money leaves by another way, after the node has looked and before the payment runs.
    person.node.meanwhile = () => {
      setTokenAccount(person.node.svm, usdc, USDC, person.main.address, 0n);
    };
    await page.press(APPROVE);
    await comesTo(
      person,
      page,
      `${MUMMYS} The transaction failed on the Solana network. Only the network fee was taken from your wallet.`,
    );
    expect(await received()).toBe(0n);
    await page.go('Activity');
    await comesTo(person, page, 'To Mummy');
    expect(page.words()).toContain(
      'then Network fee: 0.0000056 SOL The transaction failed on the Solana network. Only the network fee was taken from your wallet.',
    );
  });

  it('that keeps no record that far back: it does not guess', async () => {
    const page = await toSheet({ amount: '1.5' });
    fakeWaits();
    person.node.hold = true;
    await page.press(APPROVE);
    await goesOn(person, page, () => person.node.sent.length === 1);
    person.node.pass(20_000n);
    await comesTo(person, page, `${MUMMYS} VoxSol couldn't confirm this send`);
    expect(page.words()).toContain('Check your balance and recent activity before you send again.');
    expect(page.words()).not.toContain('Nothing left your wallet');
    expect(page.buttons().slice(-2)).toEqual(['Check again', 'Done']);
    await page.press('Done');
    expect(await form(page)).toMatchObject({ amount: '' });
  });
});

describe('a page closed in the middle', () => {
  it('after the passkey: the next one follows the same payment to its end', async () => {
    const page = await toSheet({ amount: '1.5' });
    person.node.hold = true;
    await page.press(APPROVE);
    await page.until(() => person.node.sent.length === 1);
    await page.reads('Sent to the network.');
    await page.leave();
    const later = await openSend();
    await later.reads('Sent to the network. Waiting for it to be final…');
    expect(later.words()).not.toContain('Check the transaction');
    person.node.land();
    await later.reads('Sent, and final.');
    expect(await received()).toBe(1_500_000n);
    expect(person.session.asked).toBe(1);
    expect(person.node.sent).toHaveLength(1);
  });
});

describe('a payment signed on another device', () => {
  it('is only what the server says of it here: no tick, and no link given as proof', async () => {
    const phone = await toSheet({ amount: '1.5' });
    person.node.hold = true;
    await phone.press(APPROVE);
    await phone.reads('Sent to the network. Waiting for it to be final…');
    await phone.leave();
    newDevice();
    const laptop = await openSend();
    await laptop.reads('Sent to the network. Waiting for it to be final…');
    person.node.land();
    await laptop.reads("VoxSol's server reports that this send went through.");
    expect(laptop.words()).toContain("This device didn't sign it, so it can't confirm that itself");
    expect(laptop.words()).not.toContain('Sent, and final.');
    expect(laptop.buttons()).not.toContain('Check on Solana Explorer');
    await laptop.press('Send another');
    expect(await form(laptop)).toMatchObject({ amount: '' });
    expect(await received()).toBe(1_500_000n);
  });
});

describe('a payment left waiting in another tab', () => {
  /** Two tabs, some blocks apart: one at the sheet, one opened after it. */
  async function twoTabs() {
    const first = await toSheet({ amount: '1.5' });
    person.node.pass(5n);
    const second = await openSend();
    await second.reads('You have a send waiting: 1.5 USDC to Mummy.');
    return { first, second };
  }

  it('can be reviewed here, is checked again, and goes once', async () => {
    const { first, second } = await twoTabs();
    await second.press('Review');
    await sheet(second);
    expect(sheetWords(second)).toContain('You send 1.5 USDC (about ₹135) to Mummy');
    expect(sheetWords(second)).toContain(`Full address ${person.mummy}`);
    await second.press(APPROVE);
    await second.reads(`${MUMMYS} Sent, and final.`);
    // The first tab still shows its sheet. Approving there finds the payment made, and pays nothing more.
    await first.press(APPROVE);
    await first.reads('Sent, and final.');
    expect(person.node.sent).toHaveLength(1);
    expect(await received()).toBe(1_500_000n);
  });

  it('can be called off here', async () => {
    const { first, second } = await twoTabs();
    await second.press('Cancel it');
    await second.reads('Cancelled. Nothing was sent.');
    fakeWaits();
    // The first tab signs, and the server sends nothing. That tab believes only the chain.
    await first.press(APPROVE);
    await comesTo(person, first, 'VoxSol is checking on the Solana network, from this device');
    expect(person.node.sent).toEqual([]);
    person.node.pass(400n);
    await comesTo(person, first, 'Nothing left your wallet.');
    expect(await received()).toBe(0n);
  });
});
