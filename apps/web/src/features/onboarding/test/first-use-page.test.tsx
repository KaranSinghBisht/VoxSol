// The first visit, pressed as a person presses it: the three statements, the
// passkey that signs them, and what goes wrong on the way. The real app, its
// own routes, a real Postgres and the person's own signature
// (testing/whole-app.tsx).

import { generateKeyPairSigner, type Address, type KeyPairSigner } from '@solana/kit';
import { acceptTerms, getUser } from '@voxsol/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { APPROVE, check, sheet } from '@/features/send/test/send-page';
import { stored } from '@/features/onboarding/server/test/first-use-helpers';
import type { Page } from '@/testing/open-page';
import { signsIn } from '@/testing/privy-session';
import {
  arrival,
  deploy,
  member,
  moneyOf,
  openApp,
  type Arrival,
  type Deployment,
  type HeldApp,
} from '@/testing/whole-app';
import { CURRENT_PRIVACY_VERSION, CURRENT_TERMS_VERSION } from '../contract';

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

const TITLE = 'Before you start';
const CONFIRM = 'Confirm with your passkey';
const STATEMENTS = ['18 years of age', 'Terms of Service', 'Privacy Notice'] as const;
const PAPA = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM' as Address;

let deployment: Deployment;
let person: Arrival;
/** A wallet on the sanctions list from the start. */
let listed: KeyPairSigner;
beforeAll(async () => {
  listed = await generateKeyPairSigner();
  deployment = await deploy(held, [listed.address]);
});
afterAll(() => deployment.database.stop());
beforeEach(async () => {
  person = await arrival(held, deployment);
});

/** The first screen of someone who has just signed in. */
async function openFirst(): Promise<Page> {
  const page = await openApp();
  await page.reads(TITLE);
  await page.reads('Tick all three to continue.');
  return page;
}

async function tickAll(page: Page): Promise<void> {
  for (const statement of STATEMENTS) await page.tick(statement);
}

/** The wallet itself, with their money in it, in place of the first screen. */
async function goesIn(page: Page): Promise<void> {
  await page.reads('Total value');
  await page.until(() => page.buttons().includes('Contacts'));
}

/** What the server keeps of this person. */
const kept = () => stored(deployment.database.app, person.session.userId);

/** The person closes the passkey prompt, in the way Privy says it. */
const closesIt = () =>
  Promise.reject(Object.assign(new Error('MFA canceled'), { type: 'client_error' }));

describe('someone who has just signed in', () => {
  it('confirms three things with one passkey, saves a contact and pays them', async () => {
    const page = await openFirst();
    expect(page.buttons()).not.toContain('Send');
    expect(page.words()).not.toContain('Total value');
    await tickAll(page);
    await page.press(CONFIRM);
    await goesIn(page);
    expect(page.words()).not.toContain(TITLE);
    expect(person.session.asked).toBe(1);
    const { user, statements } = await kept();
    expect(user).toMatchObject({
      walletAddress: person.main.address,
      termsVersion: CURRENT_TERMS_VERSION,
      privacyVersion: CURRENT_PRIVACY_VERSION,
    });
    expect(statements).toMatchObject([{ wallet_address: person.main.address }]);

    await page.go('Contacts');
    await page.reads('No contacts yet.');
    await page.press('Add a contact');
    await page.type('Name', 'Papa');
    await page.type('Solana address', PAPA);
    await page.press('Review');
    await page.until(() => !page.button('Save with your passkey').off);
    await page.press('Save with your passkey');
    await page.reads('Papa is saved.');
    await page.go('Send');
    await check(page, { to: 'Papa', amount: '5' });
    await sheet(page);
    await page.press(APPROVE);
    await page.reads('Sent, and final.');
    expect(await moneyOf(person, PAPA, 'USDC')).toBe(5_000_000n);
  });

  it('is asked for nothing until all three are ticked, each by them', async () => {
    const page = await openFirst();
    for (const statement of STATEMENTS) {
      expect(page.ticked(statement)).toBe(false);
      expect(page.button(CONFIRM).off).toBe(true);
      await page.press(CONFIRM);
      await page.tick(statement);
    }
    expect(page.button(CONFIRM).off).toBe(false);
    expect(page.words()).not.toContain('Tick all three to continue.');
    await page.tick('Terms of Service');
    expect(page.button(CONFIRM).off).toBe(true);
    await page.press(CONFIRM);
    expect(person.session.asked).toBe(0);
    expect(person.wire.asked).not.toContain('POST /api/onboarding');
    expect((await kept()).statements).toEqual([]);
  });

  it('can open both documents without losing the page', async () => {
    const page = await openFirst();
    expect(page.button('Terms of Service (opens in a new tab)').leads).toBe('/en/terms');
    expect(page.button('Privacy Notice (opens in a new tab)').leads).toBe('/en/privacy');
  });

  it('keeps their ticks when they close the passkey, and nothing is saved', async () => {
    const page = await openFirst();
    await tickAll(page);
    person.session.passkey = closesIt;
    await page.press(CONFIRM);
    await page.reads('You closed the passkey prompt, so nothing was signed.');
    expect(STATEMENTS.map((statement) => page.ticked(statement))).toEqual([true, true, true]);
    expect((await kept()).statements).toEqual([]);
    person.session.passkey = () => Promise.resolve();
    await page.press(CONFIRM);
    await goesIn(page);
    expect((await kept()).statements).toHaveLength(1);
  });

  it('has to set up a passkey before signing anything, on this same screen', async () => {
    person.session.enrolled = false;
    const page = await openApp();
    await page.reads('Set up a passkey or an authenticator app first');
    await tickAll(page);
    expect(page.button(CONFIRM).off).toBe(true);
    await page.press(CONFIRM);
    expect(person.session.asked).toBe(0);
    await page.press('Set up: Passkey');
    await page.until(() => !page.button(CONFIRM).off);
    await page.press(CONFIRM);
    await goesIn(page);
  });
});

describe('when it goes wrong', () => {
  it('stops for good at a wallet on the sanctions list, with only support and signing out left', async () => {
    person = await arrival(held, deployment, listed);
    const page = await openFirst();
    await tickAll(page);
    await page.press(CONFIRM);
    await page.reads("VoxSol can't be used with this wallet.");
    expect(page.button(CONFIRM).off).toBe(true);
    expect(page.button('support@voxsol.app').leads).toBe('mailto:support@voxsol.app');
    expect((await kept()).statements).toEqual([]);
    await page.press('Sign out');
    await page.reads('Invited? Sign in with Google, email or a passkey.');
    expect(page.words()).not.toContain(TITLE);
  });

  it('says when the phone has the wrong time, and works once it is right', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const slow = Date.now();
    person.session.beforeSigning = () => vi.setSystemTime(slow + 6 * 60_000);
    const page = await openFirst();
    await tickAll(page);
    await page.press(CONFIRM);
    await page.reads("Your device's clock seems to be wrong.");
    expect((await kept()).statements).toEqual([]);
    person.session.beforeSigning = null;
    await page.press(CONFIRM);
    await goesIn(page);
    vi.useRealTimers();
  });

  it.each(['question', 'answer'] as const)(
    'can be done again after a bad connection lost the %s',
    async (lost) => {
      const page = await openFirst();
      await tickAll(page);
      person.wire.loses = (asked) => (asked === 'POST /api/onboarding' ? lost : null);
      await page.press(CONFIRM);
      await page.reads("Couldn't reach VoxSol. Please try again.");
      person.wire.loses = null;
      await page.press(CONFIRM);
      await goesIn(page);
      expect((await kept()).statements).toHaveLength(1);
    },
  );

  it("refuses a wallet that Privy does not say is this person's", async () => {
    const other = await arrival(held, deployment);
    signsIn(held, { ...person.session, identityToken: other.session.identityToken });
    const page = await openFirst();
    await tickAll(page);
    await page.press(CONFIRM);
    await page.reads("VoxSol couldn't confirm that this wallet belongs to your account.");
    expect((await kept()).user.walletAddress).toBeNull();
  });
});

describe('someone who agreed to older documents', () => {
  it('is asked once more, and finds everything as they left it', async () => {
    const asha = await member(held, deployment);
    await acceptTerms(deployment.database.app, asha.user.id, '2026-11-01');
    const page = await openFirst();
    expect(page.buttons()).not.toContain('Send');
    await tickAll(page);
    await page.press(CONFIRM);
    await goesIn(page);
    await page.go('Contacts');
    for (const each of [asha.mummy, asha.ravi, asha.didi]) await page.reads(each);
    const user = await getUser(deployment.database.app, asha.user.id);
    expect(user).toMatchObject({ termsVersion: CURRENT_TERMS_VERSION });
  });
});

describe('in Hindi', () => {
  it('reads and works the same', async () => {
    const page = await openApp({ locale: 'hi' });
    await page.reads('शुरू करने से पहले');
    for (const statement of ['18 साल', 'सेवा की शर्तें', 'गोपनीयता सूचना']) await page.tick(statement);
    await page.press('अपनी पासकी से पुष्टि करें');
    await page.until(() => page.buttons().includes('कॉन्टैक्ट'));
    expect(page.words()).not.toContain('शुरू करने से पहले');
    expect((await kept()).statements).toHaveLength(1);
  });
});
