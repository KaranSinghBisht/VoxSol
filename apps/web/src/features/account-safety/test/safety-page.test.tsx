// Keeping the wallet safe, as a person does it on Home: a passkey, an
// authenticator app, a second way in, and taking the key out. The real app
// (testing/whole-app.tsx); Privy's own screens are stand-ins that report what
// Privy reports (testing/privy-session.ts).

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Page } from '@/testing/open-page';
import {
  closed,
  GOOGLE,
  linked,
  linkFails,
  opened,
  type LinkedAccount,
} from '@/testing/privy-session';
import {
  deploy,
  member,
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
vi.mock('@privy-io/react-auth/ui', async () =>
  (await import('@/testing/privy-session')).privyUi(held),
);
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

const FAILED = "That didn't finish. Please try again.";
const TAKEN = 'That account already belongs to another VoxSol user.';
const BEFORE_MONEY =
  'Before you add money, set up the three items under “Keep your wallet safe” below.';

const email = (address: string, day = '2026-12-10'): LinkedAccount => ({
  type: 'email',
  address,
  firstVerifiedAt: new Date(`${day}T09:00:00Z`),
});

async function atHome(): Promise<Page> {
  const page = await openApp();
  await page.reads('Keep your wallet safe');
  await page.reads(person.main.address);
  return page;
}

describe('the three ways back in', () => {
  it('counts each as it is set up, and then says all three are', async () => {
    person.session.enrolled = false;
    const page = await atHome();
    expect(page.words()).toContain('0 of 3 done');
    expect(page.words()).toContain(BEFORE_MONEY);
    await page.press('Set up: Passkey');
    expect(page.words()).toContain('1 of 3 done');
    expect(page.buttons()).toContain('Manage: Passkey');
    person.session.authenticator = true;
    await page.press('Set up: Authenticator app');
    expect(page.words()).toContain('2 of 3 done');
    await page.press('Add a backup email');
    expect(opened(held)).toEqual(['link email']);
    await page.act(() => {
      linked(held, 'email', [GOOGLE, email('asha.backup@example.org')]);
    });
    expect(page.words()).toContain('All three are set up. 3 of 3 done');
    expect(page.words()).not.toContain(BEFORE_MONEY);
    expect(page.words()).not.toContain(FAILED);
    // Still open while they are doing it, folded the next time they come.
    expect(page.buttons()).toContain('Change backup email');
    await page.leave();
    const next = await atHome();
    expect(next.buttons()).not.toContain('Change backup email');
    await next.press('Manage');
    expect(next.buttons()).toContain('Change backup email');
  });

  it('says when a passkey was not set up', async () => {
    person.session.enrolled = false;
    person.session.before.enrol = () => Promise.reject(new Error('Closed.'));
    const page = await atHome();
    await page.press('Set up: Passkey');
    expect(page.words()).toContain(FAILED);
    expect(page.words()).toContain('0 of 3 done');
    person.session.before.enrol = undefined;
    await page.press('Set up: Passkey');
    expect(page.words()).not.toContain(FAILED);
    expect(page.words()).toContain('1 of 3 done');
  });
});

describe('a second way in', () => {
  it('says an email is someone else’s, only once Privy’s own screen has gone', async () => {
    const page = await atHome();
    await page.press('Add a backup email');
    await page.act(() => {
      linkFails(held, 'email', 'linked_to_another_user');
    });
    expect(page.words()).not.toContain(TAKEN);
    await page.act(() => {
      closed(held);
    });
    expect(page.words()).toContain(TAKEN);
    expect(page.words()).toContain('1 of 3 done');
    await page.press('Add a backup email');
    expect(page.words()).not.toContain(TAKEN);
  });

  it('forgives a mistyped code when the next one is right', async () => {
    const page = await atHome();
    await page.press('Add a backup email');
    await page.act(() => {
      linkFails(held, 'email', 'invalid_credentials');
    });
    await page.act(() => {
      linked(held, 'email', [GOOGLE, email('asha.backup@example.org')]);
    });
    expect(page.words()).not.toContain(FAILED);
    expect(page.words()).toContain('2 of 3 done');
  });

  it('says it did not finish when Privy’s screen went with it undone', async () => {
    const page = await atHome();
    await page.press('Add a backup email');
    await page.act(() => {
      linkFails(held, 'email', 'invalid_credentials');
      closed(held);
    });
    expect(page.words()).toContain(FAILED);
  });

  it('says nothing went wrong when they only closed Privy’s screen', async () => {
    const page = await atHome();
    await page.press('Add a backup email');
    await page.act(() => {
      linkFails(held, 'email', 'exited_link_flow');
      closed(held);
    });
    expect(page.words()).not.toContain(FAILED);
    expect(page.buttons()).toContain('Add a backup email');
  });

  it('asks someone who came with an email for Google, and leaves changing it to support', async () => {
    person.session.accounts = [email('asha@example.org', '2026-12-01')];
    const page = await atHome();
    await page.press('Link a Google account');
    expect(opened(held)).toEqual(['link google']);
    await page.act(() => {
      const google = { ...GOOGLE, firstVerifiedAt: new Date('2026-12-20T09:00:00Z') };
      linked(held, 'google', [email('asha@example.org', '2026-12-01'), google]);
    });
    await page.reads('To change your backup Google account, contact support@voxsol.app');
    expect(page.buttons()).not.toContain('Change backup email');
  });

  it('does not take the same inbox twice as a backup', async () => {
    person.session.accounts = [GOOGLE, email('asha@example.com')];
    const page = await atHome();
    await page.reads("so one can't stand in for the other");
    expect(page.words()).toContain('1 of 3 done');
    await page.press('Change the email');
    expect(opened(held)).toEqual(['change email']);
  });
});

describe('taking the key out', () => {
  it('opens Privy’s own screen for this wallet, and never holds the key itself', async () => {
    const page = await atHome();
    expect(page.words()).toContain('Anyone who sees it can take everything in it.');
    await page.press('Show my private key');
    expect(opened(held)).toEqual([`private key of ${person.main.address}`]);
    expect(page.words()).not.toContain(FAILED);
  });

  it('says when Privy did not show it, and can be asked again', async () => {
    person.session.before.showKey = () => Promise.reject(new Error('Closed.'));
    const page = await atHome();
    await page.press('Show my private key');
    expect(page.words()).toContain(FAILED);
    expect(page.button('Show my private key').off).toBe(false);
  });

  it('is not offered before there is anything to approve it with', async () => {
    person.session.enrolled = false;
    const page = await atHome();
    expect(page.words()).toContain(
      'Set up a passkey or an authenticator app above before you can take this key out.',
    );
    expect(page.buttons()).not.toContain('Show my private key');
  });
});
