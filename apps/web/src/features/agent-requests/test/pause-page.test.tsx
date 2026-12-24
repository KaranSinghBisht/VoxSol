// Turning requests off and on: by the person, by Claude, and by VoxSol. The
// real app, its routes and Claude's, and a real Postgres
// (testing/whole-app.tsx, testing/claude.tsx).

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { asksToPay, connectedClaude, standing, type Claude } from '@/testing/claude';
import type { Page } from '@/testing/open-page';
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
let claude: Claude;
beforeAll(async () => {
  deployment = await deploy(held);
});
afterAll(() => deployment.database.stop());
beforeEach(async () => {
  person = await member(held, deployment);
  claude = await connectedClaude();
});

const FIVE = { amount: { value: '5', unit: 'token' } } as const;
const TO_MUMMY = 'Claude asks: send 5 USDC to Mummy';
const SWITCH = 'Let connected apps ask';
const PAUSED = 'Requests are paused, so nothing was asked for.';

/** Home, with the switch on it. */
async function home(): Promise<Page> {
  const page = await openApp();
  await page.reads(SWITCH);
  return page;
}

describe('turning requests off', () => {
  it('is the person’s to do, and to undo', async () => {
    await asksToPay(claude, 'Mummy', FIVE);
    const page = await home();
    await page.reads(TO_MUMMY);
    expect(page.ticked(SWITCH)).toBe(true);
    await page.tick(SWITCH);
    await page.reads('You turned this off. Turn it on when you want Claude to ask again.');
    await page.reads('You turned off requests from connected apps.');
    expect(page.words()).not.toContain('Waiting for your approval');
    expect(page.ticked(SWITCH)).toBe(false);
    expect(page.words()).not.toContain(TO_MUMMY);
    expect(await standing(claude)).toBe('cancelled');
    expect(await asksToPay(claude, 'Mummy', FIVE)).toMatchObject({ refused: true, words: PAUSED });

    await page.press('Turn back on');
    await page.reads('When this is on, Claude can ask you to check a payment.');
    expect(await asksToPay(claude, 'Mummy', FIVE)).toMatchObject({ refused: false });
  });

  it('leaves nothing about it on Home once no app is connected', async () => {
    const page = await home();
    await page.tick(SWITCH);
    await page.reads('You turned off requests from connected apps.');
    await page.press('Disconnect Claude');
    await page.reads('No apps are connected.');
    await page.until(() => person.wire.asking === 0);
    expect(page.words()).not.toContain('You turned off requests from connected apps.');
    expect(page.ticked(SWITCH)).toBe(false);
  });

  it('is something Claude can do too, but only the person can undo it', async () => {
    await asksToPay(claude, 'Mummy', FIVE);
    const paused = await claude.uses('pause_ai');
    expect(paused.words).toContain('Only the user can lift this, in the VoxSol app.');
    expect(await asksToPay(claude, 'Mummy', FIVE)).toMatchObject({ refused: true, words: PAUSED });
    const page = await home();
    await page.reads('Claude turned this off. You can turn it back on.');
    expect(page.words()).not.toContain(TO_MUMMY);
    expect(page.buttons()).not.toContain('Turn back on');
    await page.tick(SWITCH);
    await page.reads('When this is on, Claude can ask you to check a payment.');
    expect(await asksToPay(claude, 'Mummy', FIVE)).toMatchObject({ refused: false });
  });

  it('says when it was not saved, and stays as it was', async () => {
    const page = await home();
    person.wire.loses = (asked) => (asked === 'POST /api/agent/pause' ? 'question' : null);
    await page.tick(SWITCH);
    await page.reads("That couldn't be saved. Please try again.");
    expect(page.ticked(SWITCH)).toBe(true);
    expect(await asksToPay(claude, 'Mummy', FIVE)).toMatchObject({ refused: false });
  });

  it('is not the person’s to undo while VoxSol itself has paused everything', async () => {
    await asksToPay(claude, 'Mummy', FIVE);
    vi.stubEnv('AI_PAUSED', '1');
    expect(await asksToPay(claude, 'Mummy', FIVE)).toMatchObject({ refused: true, words: PAUSED });
    const page = await home();
    await page.reads('VoxSol has paused this for now.');
    expect(page.words()).not.toContain(TO_MUMMY);
    expect(page.ticked(SWITCH)).toBe(false);
    await page.tick(SWITCH);
    expect(person.wire.asked).not.toContain('POST /api/agent/resume');
  });
});
