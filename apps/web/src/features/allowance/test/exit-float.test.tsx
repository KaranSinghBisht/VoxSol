// The SOL this phone keeps for the AI's fees, and the key that holds it. Both
// go after a stop: the money first, then the key, and never the key while it
// still holds money. The page and the chain are those of exit-run.test.tsx.

import { SOL } from '@voxsol/allowance/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Signer } from '@/features/signing/use-signer';
import type { Page } from '@/testing/open-page';
import { openDeviceKeyStore } from '../device/store';
import { ASHA } from './browser-world';
import { journalNow } from './offer-page';
import { newcomer, openExits, setUp, type Newcomer } from './setup-page';
import { accountAt } from './spend-chain';
import { closes, fakeWaits, inTime, says } from './waits';

const held = vi.hoisted(() => ({ signer: null as Signer | null }));
vi.mock('@privy-io/react-auth', () => ({ getAccessToken: () => Promise.resolve('session-token') }));
vi.mock('@/features/signing/use-signer', () => ({ useSigner: () => held.signer }));

const HOME = 'Your money is back in your main wallet.';
const STAYED = '0.01 SOL of the fee money stayed on this phone.';
const SWEEP_OPEN = 'Bringing the fee money home was signed and Solana has not confirmed it yet.';

let person: Newcomer;
beforeEach(async () => {
  person = await newcomer();
  held.signer = person.passkey.signer;
  await setUp(person);
  person.passkey.asked = 0;
  person.node.sent.length = 0;
});

const lamportsAt = (at: string) =>
  accountAt(person.node.svm, at as Newcomer['config'])?.lamports ?? 0n;
const mainLamports = () => lamportsAt(person.main.address);

/** The phone's key for the AI, as this browser keeps it. */
async function phoneKey() {
  const store = await openDeviceKeyStore();
  return store.get(ASHA);
}

/** Stops the AI with its money, on a network that does `second` to the transaction after it. */
async function stopThen(second: () => void): Promise<Page> {
  const page = await openExits(person);
  await page.reads('The AI can spend from this allowance');
  fakeWaits();
  await page.press('Stop the AI and bring my money home');
  await says(page, 'Confirm with passkey');
  person.node.meanwhile = () => {
    if (person.node.sent.length === 2) second();
  };
  await page.press('Confirm with passkey');
  await inTime(page, () => person.node.sent.length === 2);
  return page;
}

const hold = () => {
  person.node.hold = true;
};

/** Waits until the card has nothing on its way and nothing left to press. */
function done(page: Page): Promise<void> {
  const busy = () => page.words().includes('Waiting for Solana to confirm...');
  return inTime(page, () => !busy() && page.buttons().length === 0);
}

describe('after a stop', () => {
  it('comes home by itself, and the key goes with it', async () => {
    expect(await phoneKey()).not.toBeNull();
    const page = await stopThen(() => undefined);
    await says(page, HOME);
    expect(await phoneKey()).toBeNull();
    expect(page.words()).not.toContain('fee money');
    expect(page.words()).not.toContain('key');
    expect(person.passkey.asked).toBe(1);
  });

  it('that never lands stays with its key, and one press brings it home', async () => {
    const page = await stopThen(hold);
    person.node.pass(400n);
    await says(page, STAYED);
    expect(await phoneKey()).not.toBeNull();
    expect(page.buttons()).toEqual(['Bring it home']);
    person.node.hold = false;
    const before = mainLamports();
    await page.press('Bring it home');
    await done(page);
    expect(page.words()).toContain(HOME);
    expect(page.words()).not.toContain('fee money');
    expect(mainLamports() - before).toBe(SOL / 100n - 5_000n);
    expect(await phoneKey()).toBeNull();
    expect(person.passkey.asked).toBe(1);
  });

  it('that lands and fails stays with its key too', async () => {
    const page = await stopThen(() => {
      person.node.decide = () => false;
    });
    await says(page, STAYED);
    expect(await phoneKey()).not.toBeNull();
    person.node.decide = null;
    await page.press('Bring it home');
    await done(page);
    expect(await phoneKey()).toBeNull();
  });

  it('is still offered the next time the page opens', async () => {
    const page = await stopThen(hold);
    person.node.pass(400n);
    await says(page, STAYED);
    await closes(page);
    person.node.hold = false;
    const later = await openExits(person);
    await says(later, STAYED);
    await later.press('Bring it home');
    await done(later);
    expect(later.words()).toContain(HOME);
    expect(await phoneKey()).toBeNull();
  });

  it('that lands while the page is closed is noticed later, and the key goes then', async () => {
    const page = await stopThen(hold);
    await closes(page);
    const later = await openExits(person);
    await says(later, SWEEP_OPEN);
    expect(await phoneKey()).not.toBeNull();
    person.node.hold = false;
    person.node.land();
    await inTime(later, () => !later.words().includes(SWEEP_OPEN));
    await inTime(later, () => later.words() === '');
    expect(await phoneKey()).toBeNull();
    expect(await journalNow()).toEqual({ status: 'empty' });
  });
});

describe('a key the browser will not delete', () => {
  it('is said to be left, and can be removed later', async () => {
    const page = await stopThen(() => {
      vi.stubGlobal('indexedDB', {
        open: () => {
          throw new DOMException('blocked', 'UnknownError');
        },
      });
    });
    await inTime(page, () => page.buttons().includes('Try removing the key again'));
    expect(page.words()).toContain('key');
    vi.stubGlobal('indexedDB', person.database.factory);
    await page.press('Try removing the key again');
    await done(page);
    expect(await phoneKey()).toBeNull();
    expect(page.words()).not.toContain('key');
  });
});
