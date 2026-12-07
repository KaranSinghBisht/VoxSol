import { listIssuedTransactions } from '@voxsol/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  newPrivyUserId,
  post,
  read,
  routeDeps,
  testPrivy,
  type TestPrivy,
} from '@/server/test/support/route-requests';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from '@/server/test/support/test-database';
import { onboardedUser } from '@/server/test/support/test-wallet';
import { OpenSendsResponse } from '../contract';
import { MAX_ISSUED_PER_PROPOSAL } from '../server/reissue';
import { planRoute } from '../server/send-routes';
import { ONE_SOL, throwawayWallet } from './chain-fixtures';
import {
  addContact,
  ageProposal,
  auditOf,
  callsOf,
  checkedAndSigned,
  planBody,
  plannedOver,
  removeContact,
  routeWorld,
  storedStatus,
} from './route-world';

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

/** How many proposals the user has, in any status. */
async function proposalCount(db: TestDatabase['app'], userId: string): Promise<number> {
  const rows = await db<{ n: number }[]>`
    select count(*)::int as n from voxsol.proposals where user_id = ${userId}
  `;
  return rows[0]?.n ?? -1;
}

describe('POST /api/sends: refusals, and nothing stored for any of them', () => {
  it('refuses a recipient the sanctions list names, and the user’s own listed wallet', async () => {
    const world = await routeWorld(database, privy);
    world.listed = new Set([world.recipient]);
    expect(await callsOf(world).plan(planBody(world))).toEqual([
      422,
      { error: 'recipient_blocked' },
    ]);
    world.listed = new Set([world.wallet.address]);
    expect(await callsOf(world).plan(planBody(world))).toEqual([
      422,
      { error: 'own_wallet_blocked' },
    ]);
    expect(await proposalCount(world.db, world.user.id)).toBe(0);
  });

  it('refuses when screening cannot say, as a 502 to come back to', async () => {
    const world = await routeWorld(database, privy);
    world.listed = null;
    expect(await callsOf(world).plan(planBody(world))).toEqual([
      502,
      { error: 'screening_unavailable' },
    ]);
    expect(await proposalCount(world.db, world.user.id)).toBe(0);
  });

  it('refuses a name the book has no contact for, and a book the browser verified at another change', async () => {
    const world = await routeWorld(database, privy);
    const stranger = { ...planBody(world), intent: { ...planBody(world).intent, contact: 'Ravi' } };
    expect(await callsOf(world).plan(stranger)).toEqual([409, { error: 'unknown_contact' }]);
    await addContact(world.db, world.user, 'Ravi', (await throwawayWallet()).address);
    expect(await callsOf(world).plan(planBody(world))).toEqual([409, { error: 'book_mismatch' }]);
    expect(await proposalCount(world.db, world.user.id)).toBe(0);
  });

  it('refuses over the ₹10,000 cap, saying the value', async () => {
    const world = await routeWorld(database, privy, { walletSol: 10n * ONE_SOL });
    expect(await callsOf(world).plan(planBody(world, '2'))).toEqual([
      422,
      { valueInr: '14400.00', error: 'over_cap' },
    ]);
  });

  it('refuses a send into the 0.005 SOL reserve, saying the most that can go', async () => {
    const world = await routeWorld(database, privy, { walletSol: 50_000_000n });
    expect(await callsOf(world).plan(planBody(world))).toEqual([
      422,
      { maxSol: '0.045', error: 'sol_reserve' },
    ]);
  });

  it('refuses a second plan while a send is on its way', async () => {
    const world = await routeWorld(database, privy);
    const plan = await plannedOver(world);
    const { signed } = await checkedAndSigned(world, plan, {
      token: 'SOL',
      amount: { value: '0.05', unit: 'token' },
    });
    await callsOf(world).submit(plan.proposalId, signed);
    expect(await callsOf(world).plan(planBody(world))).toEqual([409, { error: 'send_in_flight' }]);
  });

  it('refuses a plan whose save comes after another send was claimed, though its read came before', async () => {
    const world = await routeWorld(database, privy);
    const plan = await plannedOver(world);
    const { signed } = await checkedAndSigned(world, plan, {
      token: 'SOL',
      amount: { value: '0.05', unit: 'token' },
    });
    const before = await proposalCount(world.db, world.user.id);
    // The second plan has read the open sends; the first send's claim lands before it saves.
    world.whilePlanning = async () => {
      world.whilePlanning = undefined;
      await callsOf(world).submit(plan.proposalId, signed);
    };
    expect(await callsOf(world).plan(planBody(world))).toEqual([409, { error: 'send_in_flight' }]);
    expect(await storedStatus(world, plan.proposalId)).toBe('submitted');
    expect(await proposalCount(world.db, world.user.id)).toBe(before);
  });

  it('answers not_configured until a database exists, and needs a token first', async () => {
    const world = await routeWorld(database, privy);
    const noDatabase = routeDeps(privy, null);
    const headers = { 'idempotency-key': crypto.randomUUID() };
    const request = post('/api/sends', planBody(world), { token: world.token, headers });
    expect((await read(await planRoute()(request, noDatabase.deps))).slice(0, 2)).toEqual([
      503,
      { error: 'not_configured' },
    ]);
    const anonymous = post('/api/sends', planBody(world), { headers });
    expect((await read(await planRoute()(anonymous, noDatabase.deps))).slice(0, 2)).toEqual([
      401,
      { error: 'unauthorized' },
    ]);
  });
});

describe('POST /api/sends/{id}/submit', () => {
  it('claims exactly once: a second submit sends nothing and reports the same send', async () => {
    const world = await routeWorld(database, privy);
    const plan = await plannedOver(world);
    const { signed, signature } = await checkedAndSigned(world, plan, {
      token: 'SOL',
      amount: { value: '0.05', unit: 'token' },
    });
    const calls = callsOf(world);
    const answers = await Promise.all([
      calls.submit(plan.proposalId, signed),
      calls.submit(plan.proposalId, signed),
    ]);
    const later = await calls.submit(plan.proposalId, signed);
    const submitted = [200, { status: 'submitted', signature, failure: null }];
    expect([...answers, later]).toEqual([submitted, submitted, submitted]);
    expect(world.chain.sent).toHaveLength(1);
    const kinds = (await auditOf(world)).map((row) => row.kind);
    expect(kinds.filter((kind) => kind === 'approval')).toHaveLength(1);
    expect(kinds.filter((kind) => kind === 'signature')).toHaveLength(1);
  });

  it('refuses a transaction the server never issued for this proposal', async () => {
    const world = await routeWorld(database, privy);
    const first = await plannedOver(world);
    const second = await plannedOver(world);
    const { signed } = await checkedAndSigned(world, second, {
      token: 'SOL',
      amount: { value: '0.05', unit: 'token' },
    });
    expect(await callsOf(world).submit(first.proposalId, signed)).toEqual([
      422,
      { error: 'transaction_mismatch' },
    ]);
    expect(world.chain.sent).toHaveLength(0);
    expect(await storedStatus(world, first.proposalId)).toBe('pending');
  });

  it('refuses a proposal past its 10 minutes, by the database’s clock', async () => {
    const world = await routeWorld(database, privy);
    const plan = await plannedOver(world);
    const { signed } = await checkedAndSigned(world, plan, {
      token: 'SOL',
      amount: { value: '0.05', unit: 'token' },
    });
    await ageProposal(database, plan.proposalId, 11);
    const calls = callsOf(world);
    expect(await calls.submit(plan.proposalId, signed)).toEqual([409, { error: 'expired' }]);
    expect(await calls.reissue(plan.proposalId)).toEqual([409, { error: 'expired' }]);
    expect(await calls.status(plan.proposalId)).toEqual([
      200,
      { status: 'expired', signature: null, failure: null },
    ]);
    expect(world.chain.sent).toHaveLength(0);
  });
});

describe('another user’s proposal', () => {
  it('reads as not found on every route', async () => {
    const world = await routeWorld(database, privy);
    const plan = await plannedOver(world);
    const otherId = newPrivyUserId();
    const other = await throwawayWallet();
    await onboardedUser(database.app, otherId, other.address);
    const calls = callsOf(world, await privy.tokenFor(otherId));
    const notFound = [404, { error: 'proposal_not_found' }];
    expect(await calls.status(plan.proposalId)).toEqual(notFound);
    expect(await calls.reissue(plan.proposalId)).toEqual(notFound);
    expect(await calls.cancel(plan.proposalId)).toEqual(notFound);
    const { signed } = await checkedAndSigned(world, plan, {
      token: 'SOL',
      amount: { value: '0.05', unit: 'token' },
    });
    expect(await calls.submit(plan.proposalId, signed)).toEqual(notFound);
    const [, list] = await calls.list();
    expect(OpenSendsResponse.parse(list).sends).toEqual([]);
    expect(await storedStatus(world, plan.proposalId)).toBe('pending');
  });
});

describe('POST /api/sends/{id}/transaction', () => {
  it(`stops at ${String(MAX_ISSUED_PER_PROPOSAL)} transactions: the next is reissue_limit`, async () => {
    const world = await routeWorld(database, privy);
    const plan = await plannedOver(world);
    const calls = callsOf(world);
    for (let n = 1; n < MAX_ISSUED_PER_PROPOSAL; n += 1) {
      expect((await calls.reissue(plan.proposalId))[0]).toBe(200);
    }
    expect(await calls.reissue(plan.proposalId)).toEqual([409, { error: 'reissue_limit' }]);
    const issued = await listIssuedTransactions(world.db, world.user.id, plan.proposalId);
    expect(issued).toHaveLength(MAX_ISSUED_PER_PROPOSAL);
    const simulations = (await auditOf(world)).filter((row) => row.kind === 'simulation');
    expect(simulations.map((row) => row.data.messageHash)).toEqual(
      issued.map((each) => each.messageHash),
    );
  });

  it('refuses once the contact was removed from the book', async () => {
    const world = await routeWorld(database, privy);
    const plan = await plannedOver(world);
    await removeContact(world.db, world.user, 'Mummy', world.recipient);
    expect(await callsOf(world).reissue(plan.proposalId)).toEqual([
      409,
      { error: 'contact_changed' },
    ]);
  });
});

describe('POST /api/sends/{id}/cancel', () => {
  it('cancels a pending send with its outcome entry, twice alike, and never one already submitted', async () => {
    const world = await routeWorld(database, privy);
    const calls = callsOf(world);
    const pending = await plannedOver(world);
    const cancelled = [200, { status: 'cancelled', signature: null, failure: null }];
    expect(await calls.cancel(pending.proposalId)).toEqual(cancelled);
    expect(await calls.cancel(pending.proposalId)).toEqual(cancelled);
    const outcomes = (await auditOf(world)).filter((row) => row.kind === 'outcome');
    expect(outcomes.map((row) => row.data)).toEqual([
      { status: 'cancelled', slot: null, code: null },
    ]);
    const plan = await plannedOver(world);
    const { signed } = await checkedAndSigned(world, plan, {
      token: 'SOL',
      amount: { value: '0.05', unit: 'token' },
    });
    await calls.submit(plan.proposalId, signed);
    expect(await calls.cancel(plan.proposalId)).toEqual([409, { error: 'not_pending' }]);
    expect(await storedStatus(world, plan.proposalId)).toBe('submitted');
  });
});
