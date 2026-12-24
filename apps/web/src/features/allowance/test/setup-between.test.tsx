// What a setup does when something changes between the sheet and the passkey,
// or cannot be known: a figure that moved, Swig's program replaced, another
// tab at work, no answer from Solana, another person signed in. The page and
// the chain are those of setup-run.test.tsx.

import { findAllowanceTokenAccount } from '@voxsol/allowance';
import { DOLLAR, setTokenAccount, SOL, USDC } from '@voxsol/allowance/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Signer } from '@/features/signing/use-signer';
import { moment } from '@/testing/settle';
import { SWIG_DEPLOY_SLOT } from '../constants';
import { SetupSheet } from '../setup/sheet';
import { ASHA } from './browser-world';
import { postSolPrice, swigOnMainnet } from './lite-node';
import { journalNow } from './offer-page';
import {
  FIRST,
  holdingOf,
  newcomer,
  openSetup,
  SECOND,
  toAmounts,
  toFirstApproval,
  type Newcomer,
} from './setup-page';
import { accountAt } from './spend-chain';
import { fakeWaits, says } from './waits';

const held = vi.hoisted(() => ({ signer: null as Signer | null }));
vi.mock('@privy-io/react-auth', () => ({ getAccessToken: () => Promise.resolve('session-token') }));
vi.mock('@/features/signing/use-signer', () => ({ useSigner: () => held.signer }));

const CARD = 'Let an AI spend for you, within limits';
const NOTHING_MOVED = 'That did not go through, and nothing moved.';
const UNCERTAIN = 'This step may have landed. Checking the allowance again.';
const PAUSED = "A new AI allowance can't be set up right now.";
const UNCHECKED = 'Your AI allowance could not be checked just now.';
const HALFWAY = 'This setup stopped halfway';

let person: Newcomer;
beforeEach(async () => {
  person = await newcomer();
  held.signer = person.passkey.signer;
});

const mainLamports = () => accountAt(person.node.svm, person.main.address)?.lamports ?? 0n;

/** Swig's program is replaced on Solana, by a build VoxSol has not checked. */
function replaceSwig(): void {
  for (const [at, account] of swigOnMainnet(SWIG_DEPLOY_SLOT + 1n)) {
    person.node.accounts.set(at, account);
  }
}

/** The passkey is given, but only once `first` has happened. */
function meanwhile(first: () => unknown): void {
  person.passkey.given = async () => {
    person.passkey.given = () => Promise.resolve();
    await first();
  };
}

describe('a figure that moved during the passkey', () => {
  it('is named, nothing is signed, and the new figures can be approved', async () => {
    const page = await openSetup(person);
    await toFirstApproval(person, page);
    expect(page.words()).toContain('0.00649732 SOL set aside for rent');
    // Someone opens the allowance's USDC account first, so its rent is not asked for again.
    meanwhile(async () => {
      const at = await findAllowanceTokenAccount(person.wallet, USDC);
      setTokenAccount(person.node.svm, at, USDC, person.wallet, 0n);
    });
    await page.press('Approve');
    await page.reads('Please check it again.');
    expect(page.words()).toMatch(/This changed: .*what leaves/);
    expect(person.node.sent).toHaveLength(0);
    expect(page.words()).not.toContain('0.00649732 SOL set aside for rent');
    await page.press('Continue');
    await page.reads('Approve this step');
    await page.press('Approve');
    await page.reads(SECOND);
    expect(person.passkey.asked).toBe(2);
  });
});

describe('Swig’s program replaced on Solana', () => {
  it('stops a setup before it asks anything', async () => {
    const page = await openSetup(person);
    await page.reads(CARD);
    replaceSwig();
    await page.press('Continue');
    await page.reads(PAUSED);
    expect(page.words()).toContain('Nothing was sent from your wallet.');
    expect(page.buttons()).toEqual(['Close']);
    await page.press('Close');
    await page.reads(CARD);
  });

  it('while the passkey is given, signs nothing and says why', async () => {
    const page = await openSetup(person);
    await toFirstApproval(person, page);
    const before = mainLamports();
    meanwhile(replaceSwig);
    await page.press('Approve');
    await page.reads(PAUSED);
    expect(person.node.sent).toHaveLength(0);
    expect(mainLamports()).toBe(before);
    expect(await journalNow()).toEqual({ status: 'empty' });
  });
});

describe('a first step nobody can vouch for', () => {
  it('can be left, and the setup started again', async () => {
    const page = await openSetup(person);
    await toFirstApproval(person, page);
    fakeWaits();
    person.node.hold = true;
    await page.press('Approve');
    await says(page, 'Sent. Waiting for Solana to confirm...');
    person.node.pass(20_000n);
    await says(page, UNCERTAIN);
    expect(page.buttons()).toEqual(['Close']);
    person.node.hold = false;
    postSolPrice(person.node.svm);
    await page.press('Close');
    await says(page, CARD);
    await toFirstApproval(person, page);
    await page.press('Approve');
    await says(page, SECOND);
  });

  it('that did land is found on the account, with its way out', async () => {
    const page = await openSetup(person);
    await toFirstApproval(person, page);
    fakeWaits();
    person.node.hold = true;
    await page.press('Approve');
    await says(page, 'Sent. Waiting for Solana to confirm...');
    person.node.land();
    person.node.forget();
    person.node.pass(20_000n);
    await says(page, HALFWAY);
    expect(page.words()).not.toContain(UNCERTAIN);
    expect(await holdingOf(person, 'allowance', 'USDC')).toBe(5n * DOLLAR);
  });
});

describe('another tab at work on the allowance', () => {
  it('sends nothing from this one, which can try again later', async () => {
    const page = await openSetup(person);
    await toFirstApproval(person, page);
    let finish: () => void = () => undefined;
    const working = new Promise<void>((resolve) => {
      finish = resolve;
    });
    void navigator.locks.request(`voxsol-allowance:${ASHA}`, () => working);
    await page.press('Approve');
    await page.reads(NOTHING_MOVED);
    expect(person.node.sent).toHaveLength(0);
    finish();
    await page.press('Try again');
    await page.reads(FIRST);
    await page.press('Approve');
    await page.reads(SECOND);
  });
});

describe('Solana gone quiet during the passkey', () => {
  it('signs nothing, and Try again brings the step back', async () => {
    const page = await openSetup(person);
    await toFirstApproval(person, page);
    meanwhile(() => person.node.failing.add('simulateTransaction'));
    await page.press('Approve');
    await page.reads(NOTHING_MOVED);
    expect(person.node.sent).toHaveLength(0);
    expect(page.buttons()).toEqual(['Try again', 'Cancel']);
    person.node.failing.clear();
    await page.press('Try again');
    await page.reads(FIRST);
    expect(page.words()).not.toContain(NOTHING_MOVED);
    await page.press('Approve');
    await page.reads(SECOND);
  });
});

describe('a wallet whose money left while the sheet was open', () => {
  it('is told nothing moved, and is asked for less', async () => {
    const page = await openSetup(person);
    await toFirstApproval(person, page);
    const { svm } = person.node;
    const at = await findAllowanceTokenAccount(person.main.address, USDC);
    setTokenAccount(svm, at, USDC, person.main.address, 2n * DOLLAR);
    await page.press('Approve');
    await page.reads(NOTHING_MOVED);
    expect(person.node.sent).toHaveLength(0);
    await page.press('Cancel');
    await page.reads(CARD);
  });
});

describe('Solana out of reach when Home opens', () => {
  it('offers no setup until it has looked', async () => {
    person.node.failing.add('getMultipleAccounts');
    const page = await openSetup(person);
    await page.reads(UNCHECKED);
    expect(page.words()).not.toContain(CARD);
    expect(page.buttons()).toEqual(['Try again']);
    person.node.failing.clear();
    await page.press('Try again');
    await page.reads(CARD);
  });
});

describe('another person signing in on this browser', () => {
  it('starts from the card, with nothing of the last one’s', async () => {
    const page = await openSetup(person);
    await toAmounts(person, page);
    await page.type('USDC', '5');
    const other = await newcomerAt(9n);
    await page.show(<SetupSheet userId="did:privy:ravi" wallet={other} />);
    await page.reads(CARD);
    expect(page.buttons()).toEqual(['Continue']);
    await page.press('Continue');
    await page.press('Continue');
    expect(page.words()).not.toContain('Mummy');
  });

  it('is not shown the last one’s step, when it lands', async () => {
    const page = await openSetup(person);
    await toFirstApproval(person, page);
    person.node.hold = true;
    await page.press('Approve');
    await page.until(() => person.node.sent.length === 1);
    const other = await newcomerAt(9n);
    await page.show(<SetupSheet userId="did:privy:ravi" wallet={other} />);
    await page.reads(CARD);
    person.node.hold = false;
    person.node.land();
    for (let looks = 0; looks < 6; looks += 1) await page.act(moment);
    expect(page.words()).not.toContain('Approve');
    expect(page.words()).not.toContain(HALFWAY);
  });
});

/** Another wallet on the same chain, with this much SOL and nothing else. */
async function newcomerAt(sol: bigint): Promise<string> {
  const { generateKeyPairSigner, lamports } = await import('@solana/kit');
  const { address } = await generateKeyPairSigner();
  person.node.svm.airdrop(address, lamports(sol * SOL));
  return address;
}

describe('in Hindi', () => {
  it('goes from the card to an allowance', async () => {
    const page = await openSetup(person, { locale: 'hi' });
    await page.reads('एक AI को आपकी सीमा में खर्च करने दें');
    await page.press('आगे');
    await page.press('आगे');
    await page.press(`Mummy ${person.mummy}`);
    await page.press('आगे');
    await page.reads('ज़्यादा से ज़्यादा');
    await page.type('USDC', '5');
    await page.press('आगे');
    await page.reads('आपसे 2 बार मंज़ूरी माँगी जाएगी।');
    await page.press('आगे');
    await page.until(() => page.buttons().includes('मंज़ूर करें'));
    await page.press('मंज़ूर करें');
    await page.until(() => person.node.sent.length === 1 && page.buttons().includes('मंज़ूर करें'));
    await page.until(() => !page.button('मंज़ूर करें').off);
    await page.press('मंज़ूर करें');
    await page.reads('AI के लिए अलग रखा गया हिस्सा सेट हो गया है।');
    expect(await holdingOf(person, 'allowance', 'USDC')).toBe(5n * DOLLAR);
  });
});
