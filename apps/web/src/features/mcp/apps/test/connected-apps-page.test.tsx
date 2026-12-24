// Connected apps on Home: what Claude may do there, and cutting it off. The
// real app, its routes and Claude's, and a real Postgres
// (testing/whole-app.tsx, testing/claude.tsx).

import { requestAccountDeletion } from '@voxsol/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as sends from '@/features/send/test/send-page';
import { asksToPay, connectedClaude, standing } from '@/testing/claude';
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
beforeAll(async () => {
  deployment = await deploy(held);
});
afterAll(() => deployment.database.stop());
beforeEach(async () => {
  person = await member(held, deployment);
});

const FIVE = { amount: { value: '5', unit: 'token' } } as const;
const TO_MUMMY = 'Claude asks: send 5 USDC to Mummy';

describe('a connected app', () => {
  it('is shown on Home with what it may do, and when it last did', async () => {
    const before = await openApp();
    await before.reads('No apps are connected.');
    expect(before.words()).toContain('https://voxsol.app/mcp');
    await before.leave();
    const claude = await connectedClaude();
    const fresh = await openApp();
    await fresh.reads('Can read, and propose payments for you to approve');
    expect(fresh.words()).toContain('Not used yet');
    await fresh.leave();
    await claude.uses('get_limits');
    const used = await openApp();
    await used.reads('Last used');
    expect(used.words()).toContain('Claude connected.');
  });

  it('is connected with what the page gives to paste, each with its own button', async () => {
    const page = await openApp();
    await page.reads('Connect to Claude');
    await page.press('Copy Connector address');
    await page.reads("Couldn't copy. Select the text above and copy it yourself.");
    const copied: string[] = [];
    Object.assign(navigator, {
      clipboard: { writeText: (text: string) => Promise.resolve(copied.push(text)) },
    });
    await page.press('Copy Connector address');
    await page.until(() => page.buttons().includes('Copied Connector address'));
    expect(page.words()).not.toContain("Couldn't copy.");
    await page.press('Copy Claude Code command');
    await page.until(() => page.buttons().includes('Copied Claude Code command'));
    expect(copied).toEqual([
      'https://voxsol.app/mcp',
      'claude mcp add --transport http voxsol https://voxsol.app/mcp',
    ]);
    await page.until(() => page.buttons().includes('Copy Connector address'));
  });

  it('never learns a whole address, whatever it reads', async () => {
    const claude = await connectedClaude();
    await asksToPay(claude, 'Mummy', FIVE);
    const page = await openApp();
    await page.reads(TO_MUMMY);
    await page.press(`Review ${TO_MUMMY}`);
    await page.reads('Claude asked for this.');
    await page.press('Check the transaction');
    await sends.sheet(page);
    await page.press(sends.APPROVE);
    await page.reads('Sent, and final.');
    const reads = [
      'find_token',
      'get_activity',
      'get_approval_status',
      'get_limits',
      'get_portfolio',
      'list_contacts',
    ];
    const secrets = [person.main.address, person.mummy, person.ravi, person.didi];
    for (const tool of reads) {
      const told = await claude.uses(tool, tool === 'find_token' ? { query: 'USDC' } : {});
      expect([tool, told.status, told.refused]).toEqual([tool, 200, false]);
      for (const secret of secrets) expect(told.all).not.toContain(secret);
      expect(told.all).not.toContain(person.node.sent[0]);
    }
  });

  it('is cut off at once by Disconnect, and what it asked for is gone', async () => {
    const claude = await connectedClaude();
    await asksToPay(claude, 'Mummy', FIVE);
    const page = await openApp();
    await page.reads(TO_MUMMY);
    await page.press('Disconnect Claude');
    await page.reads("Disconnected. It can't read anything any more.");
    await page.reads('You disconnected Claude.');
    await page.until(() => person.wire.asking === 0);
    expect(page.words()).not.toContain('Claude asks');
    expect((await claude.uses('get_portfolio')).status).toBe(401);
    expect(await asksToPay(claude, 'Mummy', FIVE).catch(() => 'refused')).toBe('refused');
    await page.leave();
    const again = await openApp();
    await again.reads('No apps are connected.');
    expect(again.words()).not.toContain('Claude asks');
  });

  it('is still connected when Disconnect was lost on the way, and says so', async () => {
    const claude = await connectedClaude();
    const page = await openApp();
    await page.reads('Can read, and propose payments');
    person.wire.loses = (asked) => (asked.startsWith('POST /api/mcp/apps') ? 'question' : null);
    await page.press('Disconnect Claude');
    await page.reads("Couldn't disconnect. Please try again.");
    expect((await claude.uses('get_limits')).status).toBe(200);
    person.wire.loses = null;
    await page.press('Disconnect Claude');
    await page.reads('No apps are connected.');
    expect((await claude.uses('get_limits')).status).toBe(401);
  });

  it('gives way to a newer connection of the same app, which keeps what was asked', async () => {
    const older = await connectedClaude();
    await asksToPay(older, 'Mummy', FIVE);
    const newer = await connectedClaude();
    expect((await older.uses('get_limits')).status).toBe(401);
    expect((await newer.uses('get_limits')).status).toBe(200);
    expect(await standing(newer)).toBeUndefined();
    const page = await openApp();
    await page.reads(TO_MUMMY);
    await page.reads('A newer Claude connection replaced an earlier one.');
    expect(page.buttons().filter((name) => name === 'Disconnect Claude')).toHaveLength(1);
  });

  it('is cut off when the person asks to delete their account', async () => {
    const claude = await connectedClaude();
    expect((await claude.uses('get_limits')).status).toBe(200);
    await requestAccountDeletion(deployment.database.app, person.user.id);
    expect((await claude.uses('get_limits')).status).toBe(401);
  });
});

describe('a swap Claude has in mind', () => {
  const swap = (value: string, unit: string) => ({
    from: 'SOL',
    to: 'USDC',
    amount: { value, unit },
  });

  it('is estimated the same, whether it asks in tokens, dollars or rupees', async () => {
    const claude = await connectedClaude();
    for (const [value, unit] of [
      ['0.02', 'token'],
      ['3', 'usd'],
      ['270', 'inr'],
    ] as const) {
      const { fields } = await claude.uses('get_quote', swap(value, unit));
      expect(fields.estimate).toBe('3 USDC');
    }
  });

  it('cannot be asked for in rupees of SOL, which no form here takes', async () => {
    const claude = await connectedClaude();
    const { words } = await claude.uses('propose_swap', swap('270', 'inr'));
    expect(words).toContain('VoxSol takes an amount of SOL in SOL only');
    expect(await standing(claude)).toBeUndefined();
    await claude.uses('propose_swap', swap('0.02', 'token'));
    const page = await openApp();
    await page.reads('Claude asks: swap 0.02 SOL to USDC');
    expect(page.words()).not.toContain('Give the amount of SOL in SOL');
  });
});
