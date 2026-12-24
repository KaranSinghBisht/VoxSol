// Setting an allowance up, as a person does it: the real screens, pressed,
// over the real Swig program. Only Privy's prompt and VoxSol's server are
// stood in for.

import { address } from '@solana/kit';
import { discoverAllowances } from '@voxsol/allowance';
import { DOLLAR, SOL } from '@voxsol/allowance/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PYTH_SOL_USD_ACCOUNT } from '@/features/chain/sol-usd-oracle';
import type { Signer } from '@/features/signing/use-signer';
import { openDeviceKeyStore } from '../device/store';
import { ASHA } from './browser-world';
import { postSolPrice, SOL_USD } from './lite-node';
import { journalNow } from './offer-page';
import { leaveOpen } from './passkey-world';
import {
  FIRST,
  OPEN_SETUP,
  holdingOf,
  newcomer,
  openSetup,
  SECOND,
  toAmounts,
  toFirstApproval,
  type Newcomer,
} from './setup-page';
import { accountAt } from './spend-chain';
import { fakeWaits, outlive, pressHeld, says } from './waits';

const held = vi.hoisted(() => ({ signer: null as Signer | null }));
vi.mock('@privy-io/react-auth', () => ({ getAccessToken: () => Promise.resolve('session-token') }));
vi.mock('@/features/signing/use-signer', () => ({ useSigner: () => held.signer }));

const DONE = 'The allowance is set up.';
const PASSKEY = 'Waiting for your passkey...';
const SENT = 'Sent. Waiting for Solana to confirm...';
const NOTHING_MOVED = 'That did not go through, and nothing moved.';

let person: Newcomer;
async function arrive(keeps = true): Promise<void> {
  person = await newcomer(keeps);
  held.signer = person.passkey.signer;
}
beforeEach(() => arrive());

const mainLamports = () => accountAt(person.node.svm, person.main.address)?.lamports ?? 0n;

describe('setting an allowance up', () => {
  it('goes from the card on Home to an allowance on Solana', async () => {
    const page = await openSetup(person);
    await toAmounts(person, page);
    await page.type('USDC', '5');
    expect(page.words()).toContain('About ₹510.00');
    await page.type('SOL', '0.03');
    await page.press('Continue');
    await page.reads('You will be asked to approve 2 times.');
    expect(page.words()).toContain('Goes in 5 USDC Most in a day 7.058822 USDC');
    expect(page.words()).toContain(`Mummy may be paid up to 3.137254 USDC a day ${person.mummy}`);
    expect(page.words()).not.toContain('Ravi');
    expect(person.passkey.asked).toBe(0);
    await page.press('Continue');
    await page.reads(FIRST);
    expect(page.words()).toContain('Network fee 0.000015 SOL');
    expect(page.words()).toContain('Leaves your wallet 5 USDC');
    await page.press('Approve');
    await page.reads(SECOND);
    await page.press('Approve');
    await page.reads(DONE);
    expect(person.passkey.asked).toBe(2);
    expect(person.node.sent).toHaveLength(2);
    expect(await holdingOf(person, 'allowance', 'USDC')).toBe(5n * DOLLAR);
    expect(await holdingOf(person, 'allowance', 'SOL')).toBe((3n * SOL) / 100n);
    expect(await holdingOf(person, 'main', 'USDC')).toBe(95n * DOLLAR);
    expect(await journalNow()).toEqual({ status: 'empty' });
  });

  it('leaves the limits the person was shown, for this browser’s own key and no one else', async () => {
    const page = await openSetup(person);
    await toFirstApproval(person, page);
    await page.press('Approve');
    await page.reads(SECOND);
    await page.press('Approve');
    await page.reads(DONE);
    const { svm } = person.node;
    const found = await discoverAllowances(person.main.address, (addresses) =>
      Promise.resolve({
        slot: svm.getClock().slot,
        accounts: addresses.map((at) => accountAt(svm, at)),
      }),
    );
    const [account] = found.ok ? found.accounts : [];
    if (account?.kind !== 'ours') throw new Error('There is no allowance.');
    const device = await (await openDeviceKeyStore()).get(ASHA);
    expect(device).not.toBeNull();
    const roles = account.view.roles.filter((role) => role.id !== 0);
    expect(roles).toHaveLength(2);
    expect(new Set(roles.map((role) => role.authority)).size).toBe(1);
    const contacts = roles.flatMap((role) => role.contacts.map((row) => row.window.available));
    expect(contacts.sort()).toEqual([1_568_627n, 3_137_254n]);
  });

  it('is not offered again on Home once there is one', async () => {
    const page = await openSetup(person);
    await toFirstApproval(person, page);
    await page.press('Approve');
    await page.reads(SECOND);
    await page.press('Approve');
    await page.reads(DONE);
    await page.leave();
    const later = await openSetup(person);
    await later.act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(later.words()).toBe('');
  });

  it('says that this browser may forget the key, when it will not promise to keep it', async () => {
    await arrive(false);
    const page = await openSetup(person);
    await toFirstApproval(person, page);
    expect(page.words()).toContain("This browser may forget the AI's key.");
  });
});

describe('the amounts', () => {
  it.each([
    ['nothing', ''],
    ['zero', '0'],
    ['words', 'five'],
    ['more than fits', '7.058823'],
    ['more decimals than there are', '1.0000001'],
  ])('go no further with %s typed', async (_what, typed) => {
    const page = await openSetup(person);
    await toAmounts(person, page);
    await page.type('USDC', typed);
    expect(page.button('Continue').off).toBe(true);
    await page.press('Continue');
    expect(page.words()).toContain('How much');
    expect(page.words().includes('That is more than can be put in.')).toBe(typed === '7.058823');
  });

  it('go on with the most there is, to the last unit', async () => {
    const page = await openSetup(person);
    await toAmounts(person, page);
    await page.type('USDC', '7.058822');
    expect(page.button('Continue').off).toBe(false);
  });

  it('fit the prices when the sheet opens, not when Home did', async () => {
    const page = await openSetup(person);
    await page.reads('Let an AI spend for you, within limits');
    // SOL doubles while Home stays open, so half as much of it fits the same rupees.
    person.rupees.SOL = 27_000;
    postSolPrice(person.node.svm, 2n * SOL_USD);
    await toAmounts(person, page);
    await page.reads('SOL At most 0.015');
  });

  it('are not asked for without a price for SOL', async () => {
    person.node.accounts.set(address(PYTH_SOL_USD_ACCOUNT), null);
    const page = await openSetup(person);
    await page.reads('Let an AI spend for you, within limits');
    await page.press(OPEN_SETUP);
    await page.press('Continue');
    await page.press('Nobody, only swaps');
    await page.reads("A rupee price isn't available, so this can't be set up.");
    expect(page.button('Continue').off).toBe(true);
  });
});

describe('changing one’s mind', () => {
  it('shows the new amounts, and never the old, after a Cancel at the approval', async () => {
    const page = await openSetup(person);
    await toFirstApproval(person, page);
    expect(page.words()).toContain('Leaves your wallet 5 USDC');
    await page.press('Cancel');
    await page.press(OPEN_SETUP);
    await page.press('Continue');
    await page.press('Nobody, only swaps');
    await page.reads('At most');
    await page.type('USDC', '2');
    await page.type('SOL', '');
    await page.press('Continue');
    expect(page.words()).not.toContain('Goes in 5 USDC');
    await page.reads('Goes in 2 USDC');
    expect(page.words()).toContain('Nobody. Only swaps.');
    await page.press('Continue');
    await page.reads(FIRST);
    expect(page.words()).toContain('Leaves your wallet 2 USDC');
    await page.press('Approve');
    await page.reads('Set aside for rent 0.00227584 SOL');
    await page.press('Approve');
    await page.reads(DONE);
    expect(person.passkey.asked).toBe(2);
    expect(await holdingOf(person, 'allowance', 'USDC')).toBe(2n * DOLLAR);
    expect(await holdingOf(person, 'allowance', 'SOL')).toBe(0n);
  });
});

describe('the check before the first approval', () => {
  it('says nothing moved when the allowance cannot be prepared', async () => {
    const page = await openSetup(person);
    await toAmounts(person, page);
    await page.type('USDC', '5');
    person.node.failing.add('getMultipleAccounts');
    await page.press('Continue');
    await page.reads(NOTHING_MOVED);
    expect(page.button('Continue').off).toBe(true);
  });
});

describe('while the passkey is asked for', () => {
  it('says so, and nothing on the sheet can be pressed until it is given', async () => {
    const page = await openSetup(person);
    await toFirstApproval(person, page);
    const give = leaveOpen(person.passkey);
    await page.press('Approve');
    await page.reads(PASSKEY);
    expect(page.buttons()).toEqual(['Approve']);
    expect(page.button('Approve').off).toBe(true);
    await page.press('Approve');
    expect(person.passkey.asked).toBe(1);
    await page.act(give);
    await page.reads(SECOND);
    expect(page.words()).not.toContain(PASSKEY);
  });
});

describe('a first step that does not go through', () => {
  it('stays on the sheet when the person closes the passkey prompt, and asks again on a tap', async () => {
    const page = await openSetup(person);
    await toFirstApproval(person, page);
    const before = page.words();
    person.passkey.given = () =>
      Promise.reject(Object.assign(new Error('MFA canceled'), { type: 'client_error' }));
    await page.press('Approve');
    await page.until(() => person.passkey.asked === 1 && !page.button('Approve').off);
    expect(page.words()).toBe(before);
    expect(person.node.sent).toHaveLength(0);
    person.passkey.given = () => Promise.resolve();
    await page.press('Approve');
    await page.reads(SECOND);
  });

  it('offers another try or a way out, and no Stop, while there is nothing to stop', async () => {
    person.node.failing.add('simulateTransaction');
    const page = await openSetup(person);
    await toAmounts(person, page);
    await page.type('USDC', '5');
    await page.press('Continue');
    await page.reads('You will be asked to approve');
    await page.press('Continue');
    await page.reads(NOTHING_MOVED);
    expect(page.buttons()).toEqual(['Try again', 'Cancel']);
    expect(page.words().split(NOTHING_MOVED)).toHaveLength(2);
    person.node.failing.clear();
    await page.press('Try again');
    await page.reads(FIRST);
    expect(page.words()).not.toContain(NOTHING_MOVED);
  });

  it('goes back to the card on Cancel', async () => {
    person.node.failing.add('simulateTransaction');
    const page = await openSetup(person);
    await toAmounts(person, page);
    await page.type('USDC', '5');
    await page.press('Continue');
    await page.reads('You will be asked to approve');
    await page.press('Continue');
    await page.reads(NOTHING_MOVED);
    await page.press('Cancel');
    expect(page.words()).toMatch(/^Let an AI spend for you, within limits .* Set it up$/);
  });

  it('holds the button while Solana has not settled it, then says nothing moved', async () => {
    const page = await openSetup(person);
    await toFirstApproval(person, page);
    const before = mainLamports();
    fakeWaits();
    await pressHeld(person.node, page, 'Approve', SENT);
    expect(page.buttons()).toEqual(['Approve']);
    expect(page.button('Approve').off).toBe(true);
    await page.press('Approve');
    expect(person.passkey.asked).toBe(1);
    await outlive(person.node, page, 100n);
    expect(page.words()).toContain(SENT);
    person.node.pass(200n);
    await says(page, NOTHING_MOVED);
    expect(page.words()).not.toContain(SENT);
    expect(mainLamports()).toBe(before);
    person.node.hold = false;
    await page.press('Approve');
    await page.reads(SECOND);
  });

  it('says only the fee was paid when it landed and failed', async () => {
    const page = await openSetup(person);
    await toFirstApproval(person, page);
    person.node.decide = () => false;
    await page.press('Approve');
    await page.reads('That did not go through. Only the network fee was paid.');
    person.node.decide = null;
    await page.press('Approve');
    await page.reads(SECOND);
  });
});
