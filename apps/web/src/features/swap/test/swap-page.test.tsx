// Swap as a person uses it: the real screens, VoxSol's own server, a
// Postgres and a Solana chain, with Jupiter's stand-in on it
// (testing/whole-app.tsx, testing/jupiter.ts). What moved is read back from
// the chain, never from the screen.

import { SYSTEM_PROGRAM_ADDRESS } from '@solana-program/system';
import { lamports, type Address } from '@solana/kit';
import { findAllowanceTokenAccount } from '@voxsol/allowance';
import { TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { idOf } from '@/features/allowance/test/lite-node';
import type { Page } from '@/testing/open-page';
import {
  deploy,
  member,
  moneyOf,
  type Deployment,
  type HeldApp,
  type Member,
} from '@/testing/whole-app';
import { APPROVE, check, form, openSwap, sheet, sheetWords, toSheet } from './swap-page';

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

const mine = (token: TokenSymbol) => moneyOf(person, person.main.address, token);
const purse = async () => ({
  SOL: await mine('SOL'),
  USDC: await mine('USDC'),
  USDT: await mine('USDT'),
});

/** What a swap did to the wallet: what each token gained, or lost below zero. */
async function changed(work: () => Promise<void>) {
  const before = await purse();
  await work();
  const after = await purse();
  return {
    SOL: after.SOL - before.SOL,
    USDC: after.USDC - before.USDC,
    USDT: after.USDT - before.USDT,
  };
}

/** Approves the sheet, and waits for the end. */
async function approve(page: Page, what: string): Promise<void> {
  await page.press(APPROVE);
  await page.reads(`${what} Swapped, and final.`);
}

describe('a swap', () => {
  it('goes from the form to the money having moved', async () => {
    const page = await toSheet({ from: 'USDC', to: 'SOL', amount: '15' });
    expect(sheetWords(page)).toBe(
      [
        'Check before you approve From your main wallet What will change',
        'You swap 15 USDC (about ₹1,350) on Jupiter Ultra',
        'and receive at least 0.09974023 SOL (about ₹1,346).',
        'Network fee: 0.000025 SOL (about ₹0.34).',
        'This browser has no English voice to read this out, but the words are shown above.',
        'VoxSol checked this transaction on the Solana network itself, from this device.',
        'You give exactly 15 USDC You get at least 0.09974023 SOL',
        "Jupiter's quote 0.099960004 SOL Jupiter's routing fee 0.02% of the swap",
        'Network fee 0.000025 SOL Swap through Jupiter Ultra',
        "VoxSol checked this rate against SOL's price on the Solana network (Pyth), from this device.",
        "Rupee values are estimates from the prices VoxSol's server gave.",
        'The token amounts are exact.',
        'During the beta, one transaction can be worth up to ₹10,000.',
        'Approve with your passkey Cancel',
      ].join(' '),
    );
    expect(person.session.asked).toBe(0);
    const moved = await changed(() => approve(page, '15 USDC to SOL.'));
    expect(page.focused()).toBe('15 USDC to SOL. Swapped, and final.');
    expect(person.session.asked).toBe(1);
    expect(person.node.sent).toHaveLength(1);
    expect(page.button('Check on Solana Explorer').leads).toBe(
      `https://explorer.solana.com/tx/${idOf(person.node.sent[0] ?? '')}`,
    );
    // The quote arrived, and the fee was what the sheet said.
    expect(moved).toEqual({ SOL: 99_960_004n - 25_000n, USDC: -15_000_000n, USDT: 0n });
  });

  it('can give SOL, and gets the dollars', async () => {
    const page = await toSheet({ from: 'SOL', to: 'USDC', amount: '0.2' });
    const words = sheetWords(page);
    expect(words).toContain(
      'You swap 0.2 SOL (about ₹2,700) on Jupiter Ultra and receive at least 29.922068 USDC (about ₹2,693).',
    );
    expect(words).toContain(
      "Jupiter's quote 29.988001 USDC Jupiter's routing fee 0.02% of the swap",
    );
    expect(words).toContain(
      'Good to know The issuer of USDC, Circle, can freeze it in any wallet.',
    );
    const moved = await changed(() => approve(page, '0.2 SOL to USDC.'));
    expect(moved).toEqual({ SOL: -200_000_000n - 25_000n, USDC: 29_988_001n, USDT: 0n });
  });

  it('is held to one dollar each between USDC and USDT, where Jupiter takes no fee', async () => {
    const page = await toSheet({ from: 'USDC', to: 'USDT', amount: '20' });
    const words = sheetWords(page);
    expect(words).toContain(
      'You swap 20 USDC (about ₹1,800) on Jupiter Ultra and receive at least 19.972009 USDT (about ₹1,797).',
    );
    expect(words).toContain("Jupiter's quote 19.996 USDT Jupiter's routing fee None");
    expect(words).toContain(
      'VoxSol checked this rate against one dollar for each of USDC and USDT.',
    );
    const moved = await changed(() => approve(page, '20 USDC to USDT.'));
    expect(moved).toEqual({ SOL: -25_000n, USDC: -20_000_000n, USDT: 19_996_000n });
  });

  it('says what opening an account of their own costs, and costs that', async () => {
    await closeAccount('USDT');
    const page = await toSheet({ from: 'USDC', to: 'USDT', amount: '5' });
    const words = sheetWords(page);
    expect(words).toContain(
      'Opening your USDT account costs 0.00148844 SOL (about ₹20), which stays in that account.',
    );
    expect(words).toContain('Network fee 0.000025 SOL Opening your USDT account 0.00148844 SOL');
    const moved = await changed(() => approve(page, '5 USDC to USDT.'));
    expect(moved).toEqual({ SOL: -25_000n - 1_488_440n, USDC: -5_000_000n, USDT: 4_999_000n });
  });

  it('can have its fee paid by Jupiter, and is then found by the person’s own signature', async () => {
    person.jupiter.gasless = true;
    const page = await toSheet({ from: 'USDC', to: 'SOL', amount: '15' });
    const words = sheetWords(page);
    expect(words).toContain('receive at least 0.09974023 SOL (about ₹1,346). No network fee.');
    expect(words).toContain('Network fee Paid by Jupiter');
    const moved = await changed(() => approve(page, '15 USDC to SOL.'));
    expect(moved).toEqual({ SOL: 99_960_004n, USDC: -15_000_000n, USDT: 0n });
    await page.go('Activity');
    await page.reads('Swapped Out: 15 USDC · ₹1,350.00 then In: 0.099960004 SOL · ₹1,349.46');
    expect(page.words()).not.toContain('Network fee');
  });

  it('is in Activity afterwards, once, with both sides and the fee', async () => {
    const page = await toSheet({ from: 'USDC', to: 'SOL', amount: '15' });
    await approve(page, '15 USDC to SOL.');
    await page.go('Activity');
    await page.reads('Swapped Out');
    const words = page.words();
    expect(words.slice(words.indexOf('Swapped Out'))).toMatch(
      /^Swapped Out: 15 USDC · ₹1,350\.00 then In: 0\.099960004 SOL · ₹1,349\.46 then Network fee: 0\.000025 SOL Swapped, and final\. .+ Check on Solana Explorer Refresh$/,
    );
    expect(words.split('Swapped Out')).toHaveLength(2);
  });

  it('can be typed in rupees, and gives the tokens they are worth', async () => {
    const page = await openSwap();
    await check(page, { from: 'USDC', to: 'SOL', amount: '900', inRupees: true });
    await sheet(page);
    expect(sheetWords(page)).toContain(
      'You swap 10 USDC (about ₹900) on Jupiter Ultra and receive at least 0.066493485 SOL (about ₹898).',
    );
    const moved = await changed(() => approve(page, '10 USDC to SOL.'));
    expect(moved).toMatchObject({ USDC: -10_000_000n });
  });
});

/** Nobody has this account of theirs yet: the swap has to open it. */
async function closeAccount(token: 'USDC' | 'USDT'): Promise<void> {
  const mint = TOKENS[token].mint as Address;
  person.node.svm.setAccount({
    address: await findAllowanceTokenAccount(person.main.address, mint),
    programAddress: SYSTEM_PROGRAM_ADDRESS,
    data: new Uint8Array(),
    executable: false,
    lamports: lamports(0n),
    space: 0n,
  });
}

describe('a swap that is not made', () => {
  it.each([
    [
      'for want of money',
      { from: 'USDC', to: 'SOL', amount: '100.5' },
      "You don't have enough of this token for this swap.",
    ],
    [
      'over what the beta allows',
      { from: 'SOL', to: 'USDC', amount: '1' },
      'During the beta, one transaction can be worth up to ₹10,000. This one is worth about ₹13,500.00.',
    ],
    ['with nothing typed', { from: 'USDC', to: 'SOL', amount: '' }, 'Enter an amount, such as 0.5'],
    [
      'of a token for itself',
      { from: 'USDC', to: 'USDC', amount: '5' },
      'Choose two different tokens.',
    ],
  ] as const)('%s says why, and keeps what was asked for', async (_why, trade, says) => {
    const page = await openSwap();
    await check(page, trade);
    await page.reads(says);
    expect(await form(page)).toEqual(trade);
    expect(person.node.sent).toEqual([]);
    expect(person.session.asked).toBe(0);
  });

  it('leaves the SOL that pays fees, and says how much can go', async () => {
    person.node.svm.setAccount({
      address: person.main.address,
      programAddress: SYSTEM_PROGRAM_ADDRESS,
      data: new Uint8Array(),
      executable: false,
      lamports: lamports(50_000_000n),
      space: 0n,
    });
    const page = await openSwap();
    await check(page, { from: 'SOL', to: 'USDC', amount: '0.049' });
    await page.reads(
      'This would spend into the 0.005 SOL your wallet keeps for fees. You can swap at most 0.045 SOL.',
    );
    expect(person.jupiter.orders).toEqual([]);
    // The most it names is an amount that goes.
    await check(page, { from: 'SOL', to: 'USDC', amount: '0.045' });
    await sheet(page);
    const moved = await changed(() => approve(page, '0.045 SOL to USDC.'));
    expect(moved).toMatchObject({ SOL: -45_025_000n });
  });

  it('when the person cancels is called off on the server, and the form kept', async () => {
    const page = await toSheet({ from: 'SOL', to: 'USDT', amount: '0.2' });
    await page.press('Cancel');
    await page.reads('Cancelled. Nothing was swapped.');
    expect(await form(page)).toEqual({ from: 'SOL', to: 'USDT', amount: '0.2' });
    expect(person.node.sent).toEqual([]);
    expect(person.session.asked).toBe(0);
    await page.go('Activity');
    await page.reads('Nothing here yet.');
  });

  it('starts empty after one that was made', async () => {
    const page = await toSheet({ from: 'USDC', to: 'SOL', amount: '15' });
    await approve(page, '15 USDC to SOL.');
    await page.press('Swap again');
    expect(await form(page)).toMatchObject({ amount: '' });
  });
});
