// Connecting Claude, as a person does it: Claude sends their browser to
// VoxSol's own page, they decide there, and the browser goes back with a code
// that Claude's servers swap for a key. The real page and routes, and a real
// Postgres (testing/whole-app.tsx, testing/claude.tsx).

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_ID } from '@/server/test/support/route-requests';
import { ageOAuth } from '@/server/test/support/test-database';
import { asksToPay, fromClaude } from '@/testing/claude';
import { openPage } from '@/testing/open-page';
import { signsIn } from '@/testing/privy-session';
import {
  arrival,
  deploy,
  member,
  openApp,
  type Deployment,
  type HeldApp,
  type Member,
} from '@/testing/whole-app';
import { requestAccountDeletion } from '@voxsol/db';
import { CLAUDE, pkce } from '../../server/test/support';
import { ConsentAccount } from '../consent-account';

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

const TITLE = 'Connect Claude to VoxSol?';
const MAY_ASK = 'Claude may also ask me to approve sends and swaps.';
const FIVE = { amount: { value: '5', unit: 'token' } } as const;

describe('connecting Claude', () => {
  it('says what Claude gets and never gets, before anything is decided', async () => {
    const { page, stays } = await fromClaude();
    await page.reads(TITLE);
    const words = page.words();
    for (const said of [
      'Claude, from claude.ai',
      "Your contacts' names, with shortened addresses",
      "Claude can't move money, sign anything, change your limits or add contacts. Only you can, in this app.",
      'After you choose, your browser goes back to claude.ai.',
      'Every request waits in VoxSol for ten minutes and needs your own approval there.',
      'Only continue if you yourself started connecting VoxSol in Claude a moment ago, on this device. If a link or a message brought you here, tap Refuse.',
    ]) {
      expect(words).toContain(said);
    }
    expect(page.buttons()).toEqual(['Allow', 'Refuse']);
    expect(stays()).toBe(true);
    expect(person.wire.asked).not.toContain('POST /api/mcp/consent');
  });

  it('goes back to Claude with a code once allowed, and the code is its way in', async () => {
    const { page, returns } = await fromClaude();
    await page.reads(TITLE);
    await page.press('Allow');
    await page.reads('Allowed. Going back to Claude…');
    const { to, connects } = await returns();
    expect(to.origin + to.pathname).toBe(CLAUDE.redirectUri);
    expect(to.searchParams.get('state')).toBe('claude-state-1');
    const claude = await connects();
    expect((await claude.uses('get_portfolio')).status).toBe(200);
    expect(await asksToPay(claude, 'Mummy', FIVE)).toMatchObject({ refused: false });
    // The passkey is for money. Nothing here moved any.
    expect(person.session.asked).toBe(0);
    await expect(connects()).rejects.toThrow('invalid_grant');
  });

  it('lets Claude only read when asking is unticked', async () => {
    const { page, returns } = await fromClaude();
    await page.reads(TITLE);
    expect(page.ticked(MAY_ASK)).toBe(true);
    await page.tick(MAY_ASK);
    expect(page.words()).not.toContain('Claude will be able to ask for swaps');
    await page.press('Allow');
    const claude = await (await returns()).connects();
    expect((await claude.uses('list_contacts')).status).toBe(200);
    expect(await asksToPay(claude, 'Mummy', FIVE)).toMatchObject({ status: 403, refused: true });
    await page.leave();
    const home = await openApp();
    await home.reads('Claude Can read Connected');
    expect(home.words()).not.toContain('Claude asks');
  });

  it('connects nothing when refused', async () => {
    const { page, returns } = await fromClaude();
    await page.reads(TITLE);
    await page.press('Refuse');
    await page.reads('Refused. Going back to Claude…');
    const { to } = await returns();
    expect(to.origin + to.pathname).toBe(CLAUDE.redirectUri);
    expect(to.searchParams.get('error')).toBe('access_denied');
    expect(to.searchParams.get('code')).toBeNull();
    await page.leave();
    const home = await openApp();
    await home.reads('No apps are connected.');
  });

  it('is decided once, however often it is pressed', async () => {
    const { page, returns } = await fromClaude();
    await page.reads(TITLE);
    await page.press('Refuse');
    await page.press('Allow');
    expect((await returns()).to.searchParams.get('error')).toBe('access_denied');
    const decisions = person.wire.asked.filter((each) => each === 'POST /api/mcp/consent');
    expect(decisions).toHaveLength(1);
  });

  it('is asked in Hindi of someone who reads Hindi', async () => {
    const { page } = await fromClaude({ locale: 'hi' });
    await page.reads('Claude');
    await page.until(() => page.buttons().length === 2);
    expect(page.words()).toMatch(/Claude पैसे नहीं भेज सकता/);
  });
});

describe('who can connect Claude', () => {
  it('is someone signed in: the same request waits for them', async () => {
    const { session } = person;
    held.privy = null;
    const { page } = await fromClaude();
    await page.reads('Sign in to VoxSol first.');
    expect(page.words()).not.toContain(TITLE);
    expect(person.wire.asked).not.toContain('POST /api/mcp/consent/open');
    await page.act(() => {
      signsIn(held, session);
    });
    await page.reads(TITLE);
  });

  it('is someone past first use', async () => {
    await arrival(held, deployment);
    const { page } = await fromClaude();
    await page.reads('Finish setting up VoxSol first, then start connecting again from Claude.');
    expect(page.button('Go to VoxSol').leads).toBe('/en/wallet');
    expect(page.buttons()).not.toContain('Allow');
  });

  it('is nobody whose account is being deleted', async () => {
    await requestAccountDeletion(deployment.database.app, person.user.id);
    const { page } = await fromClaude();
    await page.reads("This account is being deleted, so a new connection can't be added.");
    expect(page.buttons()).not.toContain('Allow');
  });
});

describe('a connection request that cannot be used', () => {
  it('has run out after ten minutes', async () => {
    const { page, stays } = await fromClaude();
    await page.reads(TITLE);
    await ageOAuth(deployment.database, 11 * 60);
    await page.press('Allow');
    await page.reads('This connection request has expired or was already used.');
    expect(stays()).toBe(true);
  });

  it('is a link somebody else made up', async () => {
    const elsewhere = 'https://claude.example/callback';
    const request = {
      client_id: CLAUDE.clientId,
      redirect_uri: elsewhere,
      code_challenge: pkce().challenge,
      scope: 'read propose',
    };
    const memory = { read: () => request, write: () => undefined, clear: () => undefined };
    const page = await openPage(
      <ConsentAccount appId={APP_ID} request={request} memory={memory} />,
    );
    await page.reads("This connection request wasn't complete. Start again from Claude.");
    expect(page.words()).not.toContain('claude.example');
    expect(page.buttons()).toEqual([]);
  });

  it('can be tried again when the connection drops', async () => {
    const { page, returns } = await fromClaude();
    await page.reads(TITLE);
    person.wire.loses = (asked) => (asked === 'POST /api/mcp/consent' ? 'answer' : null);
    await page.press('Allow');
    await page.reads("Couldn't reach VoxSol. Please try again.");
    person.wire.loses = null;
    await page.press('Try again');
    await page.reads(TITLE);
    await page.press('Allow');
    const claude = await (await returns()).connects();
    expect((await claude.uses('list_contacts')).status).toBe(200);
  });
});
