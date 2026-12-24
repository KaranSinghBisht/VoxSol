// The whole of VoxSol at once: the signed-in screens, the site's own route
// files, a real Postgres, and the real Solana programs. Only what is outside
// VoxSol is stood in for: Privy, the prices, and the network itself.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeWaits, inTime } from '@/features/allowance/test/waits';
import { deploy, member, openApp, type Deployment, type HeldApp, type Member } from '../whole-app';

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

describe('home', () => {
  it('shows what the person has, and where to send money', async () => {
    const page = await openApp();
    await page.reads('Total value');
    await page.reads('Let an AI spend for you, within limits');
    const words = page.words();
    expect(words).toContain('SOL, USDC and USDT ₹1,53,000.00');
    expect(words).toContain('Up 2.0% in 24 hours');
    expect(words).toContain('SOL Solana ₹1,35,000.00 10 SOL');
    expect(words).toContain('USDC USD Coin ₹9,000.00 100 USDC');
    expect(words).toContain('USDT Tether USD ₹9,000.00 100 USDT');
    expect(words).toContain(`${person.main.address} Copy address`);
    expect(words).not.toContain("Couldn't");
    expect(person.session.asked).toBe(0);
  });

  it('copies the whole address, and says so when it could not', async () => {
    const page = await openApp();
    await page.press('Copy address');
    await page.reads("Couldn't copy. Select the address above and copy it yourself.");
    const copied: string[] = [];
    Object.assign(navigator, {
      clipboard: { writeText: (text: string) => Promise.resolve(copied.push(text)) },
    });
    fakeWaits();
    await page.press('Copy address');
    expect(copied).toEqual([person.main.address]);
    expect(page.buttons()).toContain('Copied');
    expect(page.words()).not.toContain("Couldn't copy.");
    await inTime(page, () => page.buttons().includes('Copy address'));
  });

  it('shows it in dollars when asked', async () => {
    const page = await openApp();
    await page.reads('Total value');
    await page.choose('Currency', 'USD · US Dollar');
    await page.reads('SOL, USDC and USDT $1,700.00');
    expect(page.words()).toContain('SOL Solana $1,500.00 10 SOL');
  });

  it('says what it could not read, and reads it when asked again', async () => {
    person.node.failing.add('getMultipleAccounts');
    const page = await openApp();
    await page.reads("Couldn't read your AI allowance just now, so the total leaves it out.");
    expect(page.words()).toContain('SOL, USDC and USDT ₹1,53,000.00');
    await page.reads('Your AI allowance could not be checked just now.');
    person.node.failing.clear();
    await page.press('Refresh');
    await page.until(() => !page.words().includes("Couldn't read"));
    await page.press('Try again');
    await page.reads('Let an AI spend for you, within limits');
  });
});
