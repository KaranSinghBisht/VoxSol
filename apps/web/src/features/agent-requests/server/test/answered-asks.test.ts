import { randomUUID } from 'node:crypto';
import { createAgentRequest, getAddressBook, getProposal, listInboxRequests } from '@voxsol/db';
import { proposeGrant } from '@voxsol/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PlanResponse as SendPlan } from '@/features/send/contract';
import { auditOf, callsOf, planBody, routeWorld } from '@/features/send/test/route-world';
import { PlanResponse as SwapPlan } from '@/features/swap/contract';
import {
  CHOICE,
  proposalCount,
  swapAuditOf,
  swapBody,
  swapCallsOf,
  swapRouteWorld,
} from '@/features/swap/test/swap-route-world';
import { testPrivy, type TestPrivy } from '@/server/test/support/route-requests';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from '@/server/test/support/test-database';

/**
 * A plan that answers one of Claude's asks, through the same routes as a
 * payment the user typed: what is stored, what is refused, and what a
 * retry hears.
 */

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

/** A user whose Claude asked to send 0.05 SOL to Mummy. */
async function askedToSend() {
  const world = await routeWorld(database, privy);
  const { id: grantId } = await proposeGrant(world.db, world.user.id);
  const [mummy] = (await getAddressBook(world.db, world.user.id)).contacts;
  if (mummy === undefined) throw new Error('the address book is empty');
  const asked = await createAgentRequest(world.db, world.user.id, {
    kind: 'send',
    token: 'SOL',
    amount: '0.05',
    unit: 'token',
    contactId: mummy.id,
    grantId,
    clientName: 'Claude',
  });
  return { world, asked, plan: callsOf(world).plan };
}

/** A user whose Claude asked to swap 10 USDC to USDT. */
async function askedToSwap() {
  const world = await swapRouteWorld(database, privy);
  const { id: grantId } = await proposeGrant(world.db, world.user.id);
  const asked = await createAgentRequest(world.db, world.user.id, {
    kind: 'swap',
    from: 'USDC',
    to: 'USDT',
    amount: '10',
    unit: 'token',
    grantId,
    clientName: 'Claude',
  });
  return { world, asked, plan: swapCallsOf(world).plan };
}

describe('a send that answers an ask', () => {
  it('is stored as Claude’s, names the ask in the audit chain, and takes it out of the inbox', async () => {
    const { world, asked, plan } = await askedToSend();
    const [status, body] = await plan({ ...planBody(world), requestId: asked.id });
    expect(status).toBe(201);
    const { proposalId } = SendPlan.parse(body);
    expect(await getProposal(world.db, world.user.id, proposalId)).toMatchObject({ source: 'mcp' });
    const intent = (await auditOf(world)).find((row) => row.kind === 'intent');
    expect(intent?.data).toMatchObject({ source: 'mcp', requestId: asked.id });
    expect(await listInboxRequests(world.db, world.user.id)).toEqual([]);
    expect(await plan({ ...planBody(world), requestId: asked.id })).toEqual([
      409,
      { error: 'request_answered' },
    ]);
  });

  it('is refused, and stores nothing, when it is not word for word what was asked', async () => {
    const { world, asked, plan } = await askedToSend();
    const other = { ...planBody(world, '0.050'), requestId: asked.id };
    expect(await plan(other)).toEqual([422, { error: 'request_mismatch' }]);
    expect(await listInboxRequests(world.db, world.user.id)).toHaveLength(1);
    const kinds = (await auditOf(world)).map((row) => row.kind);
    expect(kinds).not.toContain('intent');
  });

  it('tells a retry that overlapped the first try what the first try did', async () => {
    const { world, asked, plan } = await askedToSend();
    const body = { ...planBody(world), requestId: asked.id };
    const key = randomUUID();
    let first: Awaited<ReturnType<typeof plan>> | undefined;
    world.whilePlanning = async () => {
      world.whilePlanning = () => Promise.resolve();
      first = await plan(body, key);
    };
    const retry = await plan(body, key);
    expect(first?.[0]).toBe(201);
    expect(retry).toEqual(first);
  });

  it('leaves a plan that names no ask the user’s own', async () => {
    const { world, plan } = await askedToSend();
    const [, body] = await plan(planBody(world));
    const { proposalId } = SendPlan.parse(body);
    expect(await getProposal(world.db, world.user.id, proposalId)).toMatchObject({ source: 'app' });
    const intent = (await auditOf(world)).find((row) => row.kind === 'intent');
    expect(intent?.data).not.toHaveProperty('requestId');
    expect(await listInboxRequests(world.db, world.user.id)).toHaveLength(1);
  });
});

describe('a swap that answers an ask', () => {
  it('is stored as Claude’s, names the ask in the audit chain, and takes it out of the inbox', async () => {
    const { world, asked, plan } = await askedToSwap();
    const [status, body] = await plan({ ...swapBody(world), requestId: asked.id });
    expect(status).toBe(201);
    const { proposalId } = SwapPlan.parse(body);
    expect(await getProposal(world.db, world.user.id, proposalId)).toMatchObject({ source: 'mcp' });
    const intent = (await swapAuditOf(world)).find((row) => row.kind === 'intent');
    expect(intent?.data).toMatchObject({ source: 'mcp', requestId: asked.id });
    expect(await listInboxRequests(world.db, world.user.id)).toEqual([]);
  });

  it('is refused, and stores nothing, when it is not word for word what was asked', async () => {
    const { world, asked, plan } = await askedToSwap();
    const other = swapBody(world, { ...CHOICE, amount: { value: '10.0', unit: 'token' } });
    expect(await plan({ ...other, requestId: asked.id })).toEqual([
      422,
      { error: 'request_mismatch' },
    ]);
    expect(await proposalCount(world)).toBe(0);
    expect(await plan({ ...swapBody(world), requestId: randomUUID() })).toEqual([
      409,
      { error: 'request_gone' },
    ]);
  });
});

describe('an ask while the operator has paused', () => {
  async function paused<T>(work: () => Promise<T>): Promise<T> {
    const previous = process.env.AI_PAUSED;
    process.env.AI_PAUSED = '1';
    try {
      return await work();
    } finally {
      if (previous === undefined) delete process.env.AI_PAUSED;
      else process.env.AI_PAUSED = previous;
    }
  }

  it('does not link a swap ask, and still plans one the user started', async () => {
    await paused(async () => {
      const { world, asked, plan } = await askedToSwap();
      expect(await plan({ ...swapBody(world), requestId: asked.id })).toEqual([
        409,
        { error: 'request_paused' },
      ]);
      expect(await listInboxRequests(world.db, world.user.id)).toHaveLength(1);
      expect(await proposalCount(world)).toBe(0);
      const [status] = await plan(swapBody(world));
      expect(status).toBe(201);
    });
  });

  it('does not link a send ask, and true is not a pause', async () => {
    await paused(async () => {
      const { world, asked, plan } = await askedToSend();
      expect(await plan({ ...planBody(world), requestId: asked.id })).toEqual([
        409,
        { error: 'request_paused' },
      ]);
      expect(await listInboxRequests(world.db, world.user.id)).toHaveLength(1);
    });
    process.env.AI_PAUSED = 'true';
    try {
      const { world, asked, plan } = await askedToSwap();
      const [status] = await plan({ ...swapBody(world), requestId: asked.id });
      expect(status).toBe(201);
    } finally {
      delete process.env.AI_PAUSED;
    }
  });
});
