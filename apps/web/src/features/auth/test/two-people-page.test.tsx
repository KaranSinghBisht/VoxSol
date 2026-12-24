// One phone, two people: whoever signs in next sees nothing of the last one.
// The real app, its own routes and a real Postgres (testing/whole-app.tsx).

import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { APPROVE, check, sheet } from '@/features/send/test/send-page';
import type { Page } from '@/testing/open-page';
import { signsIn, type PrivySession } from '@/testing/privy-session';
import {
  arrival,
  deploy,
  member,
  moneyOf,
  openApp,
  type Arrival,
  type Deployment,
  type HeldApp,
  type Member,
} from '@/testing/whole-app';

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
/** Whose phone it is: they have money, contacts and a payment made. */
let asha: Member;
/** Who borrows it. Their wallet is empty. */
let bhai: Arrival;
beforeAll(async () => {
  deployment = await deploy(held);
});
afterAll(() => deployment.database.stop());
afterEach(() => vi.useRealTimers());
beforeEach(async () => {
  bhai = await arrival(held, deployment);
  // The phone and its network are Asha's from here: whoever is made last has them.
  asha = await member(held, deployment);
});

/** Everything on the screen that is Asha's alone. */
const hers = () => [
  asha.main.address,
  asha.mummy,
  asha.ravi,
  asha.didi,
  'Mummy',
  'Ravi',
  'Didi',
  '₹1,5',
  '100 USDC',
];

function nothingOfHers(page: Page): void {
  const said = page.words();
  expect(hers().filter((each) => said.includes(each))).toEqual([]);
}

/** The phone changes hands: whoever had it signs out, and minutes later the next one signs in. */
async function passesTo(page: Page, next: PrivySession): Promise<void> {
  await page.go('Home');
  await page.press('Sign out');
  await page.reads('Invited? Sign in');
  nothingOfHers(page);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.now() + 3 * 60_000);
  await page.act(() => {
    signsIn(held, next);
  });
}

async function agrees(page: Page): Promise<void> {
  await page.reads('Before you start');
  nothingOfHers(page);
  for (const each of ['18 years', 'Terms of Service', 'Privacy Notice']) await page.tick(each);
  await page.press('Confirm with your passkey');
  await page.until(() => page.buttons().includes('Contacts'));
}

it('shows the next person only their own, in every section, and hers again when she is back', async () => {
  const page = await openApp();
  await page.reads('₹1,53,000');
  await page.go('Send');
  await check(page, { to: 'Mummy', amount: '5' });
  await sheet(page);
  await page.press(APPROVE);
  await page.reads('Sent, and final.');
  await passesTo(page, bhai.session);
  await agrees(page);
  await page.reads(bhai.main.address);
  nothingOfHers(page);
  for (const [section, words] of [
    ['Send', 'Save a contact first, under Contacts.'],
    ['Swap', 'Swap between SOL, USDC and USDT'],
    ['Activity', 'Nothing here yet. Your sends, swaps and the money you receive will show here.'],
    ['Contacts', 'No contacts yet.'],
  ] as const) {
    await page.go(section);
    await page.reads(words);
    nothingOfHers(page);
  }

  await passesTo(page, asha.session);
  await page.reads(asha.main.address);
  await page.go('Activity');
  await page.reads('To Mummy');
  expect(page.words()).not.toContain(bhai.main.address);
});

it('goes on with a payment she had signed when she left, and never shows it to anyone else', async () => {
  const page = await openApp();
  await page.reads('₹1,53,000');
  await page.go('Send');
  await check(page, { to: 'Ravi', amount: '7' });
  await sheet(page);
  asha.node.hold = true;
  await page.press(APPROVE);
  await page.reads('Sent to the network.');
  await passesTo(page, bhai.session);
  await agrees(page);
  await page.go('Send');
  await page.reads('Save a contact first, under Contacts.');
  expect(page.words()).not.toContain('Sent to the network.');
  nothingOfHers(page);

  await passesTo(page, asha.session);
  await page.reads('₹1,53,000');
  await page.go('Send');
  await page.reads('Sent to the network. Waiting for it to be final…');
  asha.node.land();
  await page.reads('Sent, and final.');
  expect(asha.session.asked).toBe(1);
  expect(await moneyOf(asha, asha.ravi, 'USDC')).toBe(7_000_000n);
});

it('drops what she was still being asked to approve', async () => {
  const page = await openApp();
  await page.reads('₹1,53,000');
  await page.go('Send');
  await check(page, { to: 'Didi', amount: '9' });
  await sheet(page);
  await passesTo(page, bhai.session);
  await agrees(page);
  await page.go('Send');
  await page.reads('Save a contact first, under Contacts.');
  expect(page.buttons()).not.toContain(APPROVE);
  nothingOfHers(page);
  expect(asha.session.asked).toBe(0);
  expect(await moneyOf(asha, asha.didi, 'USDC')).toBe(0n);
});
