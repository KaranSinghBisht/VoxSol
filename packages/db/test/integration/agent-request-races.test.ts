import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../../src/client.ts';
import { toDbError } from '../../src/errors.ts';
import {
  appendAudit,
  beginAgentLink,
  createAgentRequest,
  declineAgentRequest,
  linkAgentRequest,
  pauseAgentRequests,
} from '../../src/index.ts';
import { oauthStore } from '../../src/oauth/oauth-store.ts';
import { createProposal } from '../../src/proposals/proposals.ts';
import { inTransaction } from '../../src/transaction.ts';
import { newUser } from '../support/fixtures.ts';
import { ASKED_SWAP, askedProposal, proposeGrant } from '../support/grants.ts';
import {
  startRealDatabase,
  TEST_DATABASE_URL,
  waitForBlocked,
  type RealDatabase,
} from './support/real-database.ts';

/**
 * Requests on separate sessions. Each test holds the lock its code takes,
 * waits until the others are blocked, then lets go. Without that lock
 * nobody blocks and the test fails: the advisory lock in
 * agent_requests_check_insert for the two caps, `for update` in
 * beginAgentLink for the review, `for share` on the grant for a
 * disconnect, and the order of two locks for a pause. Runs only when
 * TEST_DATABASE_URL is set.
 */

let database: RealDatabase;
let clients: Db[] = [];

async function outcome(call: Promise<unknown>): Promise<string> {
  return call.then(
    () => 'ok',
    (error: unknown) => toDbError(error).code,
  );
}

describe.skipIf(TEST_DATABASE_URL === undefined)('agent request races on a real Postgres', () => {
  beforeAll(async () => {
    database = await startRealDatabase(TEST_DATABASE_URL ?? '');
    clients = await Promise.all([database.connectApp(), database.connectApp()]);
  });

  afterAll(async () => {
    await database.stop();
  });

  it('takes the last waiting place once', async () => {
    const left = clients[0];
    const right = clients[1];
    if (left === undefined || right === undefined) throw new Error('no clients');
    const user = await newUser(left);
    const { id: grantId } = await proposeGrant(left, user.id);
    const ask = { ...ASKED_SWAP, grantId, clientName: 'Claude' };
    await createAgentRequest(left, user.id, ask);
    await createAgentRequest(left, user.id, ask);
    const gate = await database.hold(
      (tx) =>
        tx`select pg_advisory_xact_lock(hashtextextended(${`voxsol.agent_requests:${user.id}`}, 0))`,
    );
    const calls = [
      outcome(createAgentRequest(left, user.id, ask)),
      outcome(createAgentRequest(right, user.id, ask)),
    ];
    expect(await waitForBlocked(database.owner, 2), 'inserts never both blocked').toBe(true);
    await gate.release();
    expect((await Promise.all(calls)).sort()).toEqual(['agent_request_limit_pending', 'ok']);
  });

  it('takes the last place in the hour once', async () => {
    const left = clients[0];
    const right = clients[1];
    if (left === undefined || right === undefined) throw new Error('no clients');
    const user = await newUser(left);
    const { id: grantId } = await proposeGrant(left, user.id);
    const ask = { ...ASKED_SWAP, grantId, clientName: 'Claude' };
    for (let n = 0; n < 9; n += 1) {
      const created = await createAgentRequest(left, user.id, ask);
      expect(await declineAgentRequest(left, user.id, created.id)).toBe('declined');
    }
    const gate = await database.hold(
      (tx) =>
        tx`select pg_advisory_xact_lock(hashtextextended(${`voxsol.agent_requests:${user.id}`}, 0))`,
    );
    const calls = [
      outcome(createAgentRequest(left, user.id, ask)),
      outcome(createAgentRequest(right, user.id, ask)),
    ];
    expect(await waitForBlocked(database.owner, 2), 'inserts never both blocked').toBe(true);
    await gate.release();
    expect((await Promise.all(calls)).sort()).toEqual(['agent_request_limit_hourly', 'ok']);
  });

  it('links one request once when two reviews arrive together', async () => {
    const left = clients[0];
    const right = clients[1];
    if (left === undefined || right === undefined) throw new Error('no clients');
    const user = await newUser(left);
    const { id: grantId } = await proposeGrant(left, user.id);
    const created = await createAgentRequest(left, user.id, {
      ...ASKED_SWAP,
      grantId,
      clientName: 'Claude',
    });
    const review = async (db: Db): Promise<string> => {
      try {
        return await inTransaction(db, async (tx) => {
          const gate = await beginAgentLink(tx, user.id, created.id, ASKED_SWAP);
          if (gate !== 'ready') return gate;
          const proposal = await createProposal(tx, user.id, askedProposal());
          return linkAgentRequest(tx, user.id, created.id, proposal.id);
        });
      } catch (error) {
        return toDbError(error).code;
      }
    };
    const gate = await database.hold(
      (tx) => tx`select 1 from voxsol.agent_requests where id = ${created.id} for update`,
    );
    const calls = [review(left), review(right)];
    expect(await waitForBlocked(database.owner, 2), 'reviews never both blocked').toBe(true);
    await gate.release();
    // The second review waits on the lock, then finds the first one's link: answered.
    expect((await Promise.all(calls)).sort()).toEqual(['answered', 'linked']);
    const rows = await database.owner<{ n: number }[]>`
      select count(*)::int as n from voxsol.proposals where user_id = ${user.id}
    `;
    expect(rows[0]?.n).toBe(1);
  });

  it('finishes a pause and a review that each hold the lock the other takes next', async () => {
    const left = clients[0];
    const right = clients[1];
    if (left === undefined || right === undefined) throw new Error('no clients');
    const user = await newUser(left);
    const { id: grantId } = await proposeGrant(left, user.id);
    const created = await createAgentRequest(left, user.id, {
      ...ASKED_SWAP,
      grantId,
      clientName: 'Claude',
    });
    let held = (): void => undefined;
    const isHeld = new Promise<void>((resolve) => {
      held = resolve;
    });
    let go = (): void => undefined;
    const release = new Promise<void>((resolve) => {
      go = resolve;
    });
    const review = inTransaction(left, async (tx) => {
      const gate = await beginAgentLink(tx, user.id, created.id, ASKED_SWAP);
      if (gate !== 'ready') return gate;
      held();
      await release;
      const proposal = await createProposal(tx, user.id, askedProposal());
      const linked = await linkAgentRequest(tx, user.id, created.id, proposal.id);
      // As a plan's save does next: the audit chain's lock, while it still holds the request's.
      const { intent } = askedProposal();
      const data = { source: 'mcp' as const, intent };
      await appendAudit(tx, user.id, { kind: 'intent', proposalId: proposal.id, data });
      return linked;
    }).then(
      (result) => result,
      (error: unknown) => toDbError(error).code,
    );
    await isHeld;
    const pausing = outcome(pauseAgentRequests(right, user.id, 'user'));
    expect(await waitForBlocked(database.owner, 1), 'pause never waited on the request').toBe(true);
    go();
    expect((await Promise.all([review, pausing])).sort()).toEqual(['linked', 'ok']);
    const row = await database.owner<{ status: string; proposal_id: string | null }[]>`
      select status, proposal_id from voxsol.agent_requests where id = ${created.id}
    `;
    expect(row[0]?.status).toBe('pending');
    expect(row[0]?.proposal_id).not.toBeNull();
  });

  it('refuses an ask that a disconnect got ahead of', async () => {
    const [left, right] = clients;
    if (left === undefined || right === undefined) throw new Error('no clients');
    const user = await newUser(left);
    const { id: grantId } = await proposeGrant(left, user.id);
    const disconnect = await database.hold((tx) =>
      oauthStore(tx).revokeGrantForUser(user.id, grantId),
    );
    const ask = { ...ASKED_SWAP, grantId, clientName: 'Claude' };
    const asking = outcome(createAgentRequest(right, user.id, ask));
    expect(await waitForBlocked(database.owner, 1), 'the ask did not wait').toBe(true);
    await disconnect.release();
    expect(await asking).toBe('not_found');
  });
});
