// The server's limits on how often one person may ask are there to stop a loop,
// never a person, however fast they are (testing/whole-app.tsx).

import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import * as sends from '@/features/send/test/send-page';
import {
  deploy,
  member,
  moneyOf,
  openApp,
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
let person: Member;
beforeAll(async () => {
  deployment = await deploy(held);
});
afterAll(() => deployment.database.stop());
beforeEach(async () => {
  person = await member(held, deployment);
});

/** What each section says once it has everything it asked for. */
const SECTIONS = {
  Send: 'Check the transaction',
  Swap: 'Check the swap',
  Activity: 'Nothing here yet.',
  Contacts: 'Mummy',
  Home: '₹1,53,000',
} as const;

it('lets someone look through every section twice without waiting', async () => {
  const page = await openApp();
  await page.reads(SECTIONS.Home);
  for (const [section, words] of [...Object.entries(SECTIONS), ...Object.entries(SECTIONS)]) {
    await page.go(section);
    await page.reads(words);
    await page.until(() => person.wire.asking === 0);
    expect(page.words()).not.toContain("Couldn't");
  }
});

it('lets someone pay five times in a row without waiting', async () => {
  const page = await sends.openSend();
  for (let paid = 1n; paid <= 5n; paid += 1n) {
    await sends.check(page, { amount: '1' });
    await sends.sheet(page);
    await page.press(sends.APPROVE);
    await page.reads('Sent, and final.');
    expect(await moneyOf(person, person.mummy, 'USDC')).toBe(paid * 1_000_000n);
    await page.press('Send another');
  }
});
