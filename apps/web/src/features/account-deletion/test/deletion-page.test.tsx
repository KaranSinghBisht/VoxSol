// Deleting an account, pressed as a person presses it: what they are told and
// asked for first, the seven days, changing their mind, and what is left once
// the daily job has erased it. The real app, its own routes and job, a real
// Postgres and the person's own passkey (testing/whole-app.tsx).

import { getUser, readDeletionDue } from '@voxsol/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { newDevice } from '@/features/allowance/test/browser-world';
import { fakeWaits, says } from '@/features/allowance/test/waits';
import { APPROVE, check, sheet } from '@/features/send/test/send-page';
import { ageDeletionRequest } from '@/server/test/support/test-database';
import type { Page, PageOptions } from '@/testing/open-page';
import { CRON_SECRET } from '@/testing/site';
import {
  deploy,
  member,
  moneyOf,
  openApp,
  type Deployment,
  type HeldApp,
  type Member,
} from '@/testing/whole-app';
import { formatDeletionDate } from '../deletion-date';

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

const ROW = 'Delete my VoxSol account';
const DELETE = 'Delete my account';
const KEEP = 'Keep my account';

let deployment: Deployment;
let person: Member;
beforeAll(async () => {
  deployment = await deploy(held);
});
afterAll(() => deployment.database.stop());
beforeEach(async () => {
  person = await member(held, deployment);
});

async function openHome(options?: Pick<PageOptions, 'locale'>): Promise<Page> {
  const page = await openApp(options);
  await page.reads('₹1,53,000');
  return page;
}

/** When the server will erase this account, or null. */
const due = () => readDeletionDue(deployment.database.app, person.user.id);

/** The line across the top, with the day the server really has. */
async function deletesOn(page: Page): Promise<void> {
  await page.until(() => page.buttons().includes(KEEP));
  const date = await due();
  if (date === null) throw new Error('The server has no request.');
  const day = formatDeletionDate(date.toISOString(), 'en');
  expect(page.words()).toContain(`This account will be deleted on ${day}.`);
}

describe('asking', () => {
  it('says what goes, what stays and what they hold, and takes one passkey', async () => {
    const page = await openHome();
    await page.press(ROW);
    expect(page.focused()).toBe(ROW);
    const words = page.words();
    for (const said of [
      'Your VoxSol account, your address book, your activity in the app',
      'Your wallet and your money stay on the blockchain',
      'The account is deleted once 7 days have passed.',
      'You still hold SOL 10 USDC 100 USDT 100',
    ]) {
      expect(words).toContain(said);
    }
    expect(await due()).toBeNull();
    const before = Date.now();
    await page.press(DELETE);
    await deletesOn(page);
    expect(person.session.asked).toBe(1);
    const sevenDays = 7 * 24 * 60 * 60 * 1000;
    expect(Math.abs(((await due())?.getTime() ?? 0) - before - sevenDays)).toBeLessThan(60_000);
    expect(page.words()).not.toContain('What will be deleted');
  });

  it('does nothing when they cancel, or close the passkey', async () => {
    const page = await openHome();
    await page.press(ROW);
    await page.press('Cancel');
    expect(page.words()).not.toContain('What will be deleted');
    await page.press(ROW);
    person.session.passkey = () =>
      Promise.reject(Object.assign(new Error('MFA canceled'), { type: 'client_error' }));
    await page.press(DELETE);
    await page.reads("That didn't finish. Please try again.");
    expect(person.wire.asked).not.toContain('POST /api/me/deletion');
    expect(await due()).toBeNull();
    expect(page.buttons()).not.toContain(KEEP);
  });

  it.each([
    ['en', ROW, 'Type DELETE to confirm', 'delete', 'DELETE', DELETE],
    ['hi', 'मेरा VoxSol खाता डिलीट करें', 'पुष्टि के लिए हटाएँ लिखें', 'हटा', 'हटाएं', 'मेरा खाता डिलीट करें'],
  ] as const)(
    'asks for a word where there is no passkey yet (%s)',
    async (locale, row, label, wrong, right, confirm) => {
      person.session.enrolled = false;
      const page = await openHome({ locale });
      await page.press(row);
      expect(page.button(confirm).off).toBe(true);
      await page.type(label, wrong);
      expect(page.button(confirm).off).toBe(true);
      await page.press(confirm);
      expect(await due()).toBeNull();
      await page.type(label, ` ${right} `);
      await page.press(confirm);
      await page.until(() => !page.buttons().includes(confirm));
      expect(await due()).not.toBeNull();
      expect(person.session.asked).toBe(0);
    },
  );

  it('ends a payment that still waited for them, and they can still move their money', async () => {
    fakeWaits();
    const page = await openHome();
    await page.go('Send');
    await check(page, { amount: '3' });
    await sheet(page);
    await page.go('Home');
    await page.press(ROW);
    await page.press(DELETE);
    await deletesOn(page);
    await page.go('Send');
    await page.press(APPROVE);
    await page.reads('Still confirming.');
    person.node.pass(400n);
    await says(page, 'Nothing left your wallet.');
    await page.press('Start again');
    await check(page, { amount: '4' });
    await sheet(page);
    await page.press(APPROVE);
    await says(page, 'Sent, and final.');
    expect(await moneyOf(person, person.mummy, 'USDC')).toBe(4_000_000n);
  });
});

describe('changing their mind', () => {
  it('keeps the account with one tap, and everything in it', async () => {
    const page = await openHome();
    await page.press(ROW);
    await page.press(DELETE);
    await deletesOn(page);
    await page.press(KEEP);
    await page.until(() => !page.buttons().includes(KEEP));
    expect(await due()).toBeNull();
    expect(page.words()).not.toContain('This account will be deleted');
    await page.go('Contacts');
    await page.reads(person.mummy);
  });

  it('can be done from another device, which says so when it opens', async () => {
    const phone = await openHome();
    await phone.press(ROW);
    await phone.press(DELETE);
    await deletesOn(phone);
    await phone.leave();
    newDevice();
    const laptop = await openHome();
    await deletesOn(laptop);
    await laptop.press(KEEP);
    await laptop.until(() => !laptop.buttons().includes(KEEP));
    expect(await due()).toBeNull();
  });
});

describe('on a bad connection', () => {
  it('asks again when the answer never came, and the seven days still count from the first', async () => {
    const page = await openHome();
    person.wire.loses = (asked) => (asked === 'POST /api/me/deletion' ? 'answer' : null);
    await page.press(ROW);
    await page.press(DELETE);
    await page.reads("That didn't finish. Please try again.");
    const first = await due();
    expect(first).not.toBeNull();
    person.wire.loses = null;
    await page.press(DELETE);
    await deletesOn(page);
    expect(await due()).toEqual(first);
  });

  it('never says it was kept when it was not', async () => {
    const page = await openHome();
    await page.press(ROW);
    await page.press(DELETE);
    await deletesOn(page);
    // It is asked for already: the line across the top is where to undo it.
    expect(page.buttons()).not.toContain(ROW);
    person.wire.loses = (asked) => (asked === 'DELETE /api/me/deletion' ? 'question' : null);
    await page.press(KEEP);
    await page.reads("That didn't finish. Please try again.");
    await deletesOn(page);
    person.wire.loses = (asked) => (asked === 'DELETE /api/me/deletion' ? 'answer' : null);
    await page.press(KEEP);
    await page.until(() => !page.button(KEEP).off);
    expect(page.words()).toContain("That didn't finish. Please try again.");
    expect(await due()).toBeNull();
    person.wire.loses = null;
    await page.press(KEEP);
    await page.until(() => !page.buttons().includes(KEEP));
    expect(page.words()).not.toContain("That didn't finish. Please try again.");
    expect(page.buttons()).toContain(ROW);
  });
});

/** The daily job, asked as Vercel asks it. */
async function dailyJob(): Promise<void> {
  const headers = { authorization: `Bearer ${CRON_SECRET}` };
  const response = await fetch('/api/jobs/housekeeping', { headers });
  expect(response.status).toBe(200);
}

describe('after seven days', () => {
  it('erases the account and nothing of the money, and says so to a page left open', async () => {
    const page = await openHome();
    await page.press(ROW);
    await page.press(DELETE);
    await deletesOn(page);
    await dailyJob();
    expect(await getUser(deployment.database.app, person.user.id)).not.toBeNull();
    await ageDeletionRequest(deployment.database, person.user.id, 'due');
    await dailyJob();
    expect(await getUser(deployment.database.app, person.user.id)).toBeNull();
    await page.press(KEEP);
    await page.reads('This account was already deleted. Reload the page to start again.');
    expect(await moneyOf(person, person.main.address, 'USDC')).toBe(100_000_000n);

    await page.leave();
    const again = await openApp();
    await again.reads('Before you start');
    expect(again.words()).not.toContain('Mummy');
    expect(again.words()).not.toContain('This account will be deleted');
  });
});
