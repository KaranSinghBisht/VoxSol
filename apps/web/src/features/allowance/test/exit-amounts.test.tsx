// What the way out's sheet promises, while it lies open: the figures move
// with the chain, the switches change what comes home, and nothing is signed
// that the person was not shown. The page and the chain are those of
// exit-run.test.tsx.

import { lamports } from '@solana/kit';
import { findAllowanceTokenAccount } from '@voxsol/allowance';
import { DOLLAR, setTokenAccount, USDC, WSOL } from '@voxsol/allowance/testing';
import { SYSTEM_PROGRAM } from '@voxsol/solana/check';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { publishPortfolio, snapshotOf } from '@/features/portfolio/loaded-holdings';
import type { Signer } from '@/features/signing/use-signer';
import type { Page } from '@/testing/open-page';
import { holdingsNow } from './browser-world';
import { holdingOf, newcomer, openExits, setUp, type Newcomer } from './setup-page';
import { accountAt } from './spend-chain';
import { fakeWaits, inTime, says } from './waits';

const held = vi.hoisted(() => ({ signer: null as Signer | null }));
vi.mock('@privy-io/react-auth', () => ({ getAccessToken: () => Promise.resolve('session-token') }));
vi.mock('@/features/signing/use-signer', () => ({ useSigner: () => held.signer }));

const AI_ON = 'The AI can spend from this allowance';
const HOME = 'Your money is back in your main wallet.';
const BOTH = 'Stop the AI and bring my money home';
const CONFIRM = 'Confirm with passkey';
const CHANGED = 'The amounts changed. Look again, then confirm.';
const CLOSE = 'Also close the empty accounts';
const UNWRAP = 'Turn wrapped SOL back into SOL';

let person: Newcomer;
beforeEach(async () => {
  person = await newcomer();
  held.signer = person.passkey.signer;
  await setUp(person);
  person.passkey.asked = 0;
  person.node.sent.length = 0;
});

async function toSheet(): Promise<Page> {
  const page = await openExits(person);
  await page.reads(AI_ON);
  fakeWaits();
  await page.press(BOTH);
  await says(page, CONFIRM);
  return page;
}

/** Someone sends the allowance USDC, which leaves it with this much. */
async function topUp(amount: bigint): Promise<void> {
  const at = await findAllowanceTokenAccount(person.wallet, USDC);
  setTokenAccount(person.node.svm, at, USDC, person.wallet, amount);
}

/** What the main wallet holds in all, as lamports. */
const mainLamports = () => accountAt(person.node.svm, person.main.address)?.lamports ?? 0n;

function leaveInMain(amount: bigint): void {
  person.node.svm.setAccount({
    address: person.main.address,
    data: new Uint8Array(),
    executable: false,
    lamports: lamports(amount),
    programAddress: SYSTEM_PROGRAM,
    space: 0n,
  });
}

describe('the figures', () => {
  it('carry their worth once Home knows the prices', async () => {
    publishPortfolio(
      snapshotOf({ state: 'ready', holdings: holdingsNow(), updatedAt: 0, problem: null }),
    );
    onTestFinished(() => {
      publishPortfolio({ status: 'pending' });
    });
    const page = await toSheet();
    expect(page.words()).toContain('and 5 USDC (about ₹450).');
    expect(page.words()).toContain('Network fee: 0.000015 SOL (about ₹0.20).');
    expect(page.words()).not.toContain('price unavailable');
  });

  it('follow what the allowance holds, and the button waits to be looked at again', async () => {
    const page = await toSheet();
    expect(page.words()).toContain('0.03873252 SOL 5 USDC');
    await topUp(7n * DOLLAR);
    await says(page, CHANGED);
    expect(page.words()).toContain('0.03873252 SOL 7 USDC');
    expect(page.button(CONFIRM).off).toBe(true);
    await page.press(CONFIRM);
    expect(person.passkey.asked).toBe(0);
    await inTime(page, () => !page.button(CONFIRM).off);
    await page.press(CONFIRM);
    await says(page, HOME);
    expect(await holdingOf(person, 'main', 'USDC')).toBe(102n * DOLLAR);
  });

  it('that moved during the passkey are shown before anything is sent', async () => {
    const page = await toSheet();
    person.passkey.given = () => {
      person.passkey.given = () => Promise.resolve();
      return topUp(7n * DOLLAR);
    };
    await page.press(CONFIRM);
    await says(page, CHANGED);
    expect(page.words()).toContain('0.03873252 SOL 7 USDC');
    expect(person.node.sent).toHaveLength(0);
    await inTime(page, () => !page.button(CONFIRM).off);
    await page.press(CONFIRM);
    await says(page, HOME);
    expect(person.passkey.asked).toBe(2);
    expect(await holdingOf(person, 'main', 'USDC')).toBe(102n * DOLLAR);
  });
});

describe('the switches, under More', () => {
  it('leave the empty accounts open, and say so', async () => {
    const page = await toSheet();
    await page.press('More');
    expect(page.ticked(CLOSE)).toBe(true);
    expect(page.words()).not.toContain('The empty USDC account stays open.');
    await page.tick(CLOSE);
    await says(page, 'The empty USDC account stays open.');
    expect(page.ticked(CLOSE)).toBe(false);
    await inTime(page, () => !page.button(CONFIRM).off);
    await page.press(CONFIRM);
    await says(page, HOME);
    expect(await holdingOf(person, 'allowance', 'USDC')).toBe(0n);
    expect(await holdingOf(person, 'main', 'USDC')).toBe(100n * DOLLAR);
  });

  it('leave wrapped SOL where it is, and say so', async () => {
    const page = await toSheet();
    await page.press('More');
    await page.tick(UNWRAP);
    await says(page, 'Wrapped SOL stays where it is.');
    expect(page.ticked(UNWRAP)).toBe(false);
    await inTime(page, () => !page.button(CONFIRM).off);
    await page.press(CONFIRM);
    await inTime(page, () => person.node.sent.length > 0 && page.words().includes('Done.'));
    expect(await holdingOf(person, 'allowance', 'SOL')).toBe(30_000_000n);
    expect(await holdingOf(person, 'main', 'USDC')).toBe(100n * DOLLAR);
    expect(page.words()).not.toContain(HOME);
    expect(page.buttons()).toEqual(['Bring my money home']);
  });
});

describe('a wallet with too little SOL for the fee', () => {
  it('is told so, and nothing is signed', async () => {
    leaveInMain(10_000n);
    const page = await openExits(person);
    await page.reads(AI_ON);
    fakeWaits();
    await page.press(BOTH);
    await says(page, 'Your wallet needs a little SOL for the network fee.');
    expect(page.buttons()).not.toContain(CONFIRM);
    expect(mainLamports()).toBe(10_000n);
    leaveInMain(1_000_000_000n);
    await page.press(BOTH);
    await says(page, CONFIRM);
    expect(page.words()).not.toContain('needs a little SOL');
  });
});

describe('wrapped SOL in the allowance', () => {
  it('comes home as SOL, all of it', async () => {
    const at = await findAllowanceTokenAccount(person.wallet, WSOL);
    const inside = accountAt(person.node.svm, at)?.lamports ?? 0n;
    expect(inside).toBeGreaterThan(30_000_000n);
    const page = await toSheet();
    await page.press(CONFIRM);
    await says(page, HOME);
    expect(accountAt(person.node.svm, at)).toBeNull();
  });
});
