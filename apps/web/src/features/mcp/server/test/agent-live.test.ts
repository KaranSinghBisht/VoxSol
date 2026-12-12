import { createAgentRequest, getAddressBook, requestAccountDeletion } from '@voxsol/db';
import { proposeGrant } from '@voxsol/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { userWithMom } from '@/features/voice/server/test/fixtures';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from '@/server/test/support/test-database';
import { liveAgent } from '../tools/agent-live';

/** The ask tools' own wiring to the database: the rest of their tests use stand-ins. */

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

const SWAP = { from: 'USDC', to: 'SOL', amount: '10', unit: 'token' } as const;

async function world() {
  const { user } = await userWithMom(database.app);
  const { id: grantId } = await proposeGrant(database.app, user.id);
  const [mom] = (await getAddressBook(database.app, user.id)).contacts;
  if (mom === undefined) throw new Error('the address book is empty');
  return { user, grantId, mom, agent: liveAgent(database.app, {}) };
}

describe('the ask tools on the database', () => {
  it('asks, lists and cancels for the connection that asked', async () => {
    const { user, grantId, mom, agent } = await world();
    const swap = await agent.createSwap(user.id, grantId, 'Claude', SWAP);
    const payment = { token: 'USDC', amount: '200', unit: 'inr', contactId: mom.id } as const;
    const send = await agent.createSend(user.id, grantId, 'Claude', payment);
    if (typeof swap === 'string' || typeof send === 'string') throw new Error('refused');
    expect(send.contactEnding).toBe(mom.address.slice(-4));
    expect(await agent.cancel(user.id, grantId, swap.id)).toBe('cancelled');
    const listed = await agent.list(user.id, grantId);
    expect(listed.map((row) => [row.id, row.status])).toEqual([
      [send.id, 'pending'],
      [swap.id, 'cancelled'],
    ]);
  });

  it('gives a fixed reason for each ask that is not stored', async () => {
    const { user, grantId, mom, agent } = await world();
    const stranger = { token: 'SOL', amount: '1', unit: 'token', contactId: user.id } as const;
    expect(await agent.createSend(user.id, grantId, 'Claude', stranger)).toBe('unknown_contact');
    for (let waiting = 0; waiting < 3; waiting += 1) {
      await agent.createSend(user.id, grantId, 'Claude', { ...stranger, contactId: mom.id });
    }
    expect(await agent.createSwap(user.id, grantId, 'Claude', SWAP)).toBe('limited');
    await agent.pause(user.id);
    expect(await agent.createSwap(user.id, grantId, 'Claude', SWAP)).toBe('paused');
    const direct = { kind: 'swap', ...SWAP, grantId, clientName: 'Claude' } as const;
    await expect(createAgentRequest(database.app, user.id, direct)).rejects.toMatchObject({
      code: 'agent_paused',
    });
  });

  it('reads the operator’s pause when it is asked, and only an exact 1 counts', () => {
    expect(liveAgent(database.app, { AI_PAUSED: '1' }).appPaused()).toBe(true);
    expect(liveAgent(database.app, { AI_PAUSED: 'true' }).appPaused()).toBe(false);
    expect(liveAgent(database.app, {}).appPaused()).toBe(false);
  });
  it('asks for nothing while the account is being deleted', async () => {
    const { user, grantId, agent } = await world();
    await requestAccountDeletion(database.app, user.id);
    expect(await agent.createSwap(user.id, grantId, 'Claude', SWAP)).toBe('deleting');
  });
});
