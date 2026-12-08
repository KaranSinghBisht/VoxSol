import { getLedgerEntry } from '@voxsol/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ServerLog } from '@/observability/server-log';
import { auditWriterFor } from '@/server/audit-trail';
import { testPrivy, type TestPrivy } from '@/server/test/support/route-requests';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from '@/server/test/support/test-database';
import { dbSendStore } from '../server/db-store';
import type { SimulationAudit } from '../server/records';
import {
  ageProposal,
  auditOf,
  callsOf,
  checkedAndSigned,
  plannedOver,
  routeWorld,
  type RouteWorld,
} from './route-world';

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

function storeOf(world: RouteWorld) {
  return dbSendStore({ db: world.db, audit: auditWriterFor(world.user.id, vi.fn<ServerLog>()) });
}

const issued = (n: number) => ({
  messageHash: n.toString(16).padStart(64, '0'),
  lastValidBlockHeight: 1_000_150n,
  networkFee: 5_000n,
  accountDeposit: 0n,
});
const simulation = (n: number): SimulationAudit => ({
  changes: [],
  feeLamports: '5000',
  messageHash: issued(n).messageHash,
});

describe('the store over @voxsol/db: what the database refuses, as the steps name it', () => {
  it('records a reissue with its simulation entry, and answers the database’s refusals', async () => {
    const world = await routeWorld(database, privy);
    const store = storeOf(world);
    const plan = await plannedOver(world);
    const id = plan.proposalId;
    expect(await store.recordReissue(world.user.id, id, issued(1), simulation(1))).toBe('recorded');
    expect(await store.recordReissue(world.user.id, id, issued(1), simulation(1))).toBe(
      'reissue_limit',
    );
    for (let n = 2; n <= 19; n += 1) {
      await store.recordReissue(world.user.id, id, issued(n), simulation(n));
    }
    expect(await store.recordReissue(world.user.id, id, issued(99), simulation(99))).toBe(
      'reissue_limit',
    );
    const other = await plannedOver(world);
    await ageProposal(database, other.proposalId, 11);
    expect(
      await store.recordReissue(world.user.id, other.proposalId, issued(5), simulation(5)),
    ).toBe('expired');
    const third = await plannedOver(world);
    await store.cancel(world.user.id, third.proposalId);
    expect(
      await store.recordReissue(world.user.id, third.proposalId, issued(6), simulation(6)),
    ).toBe('not_pending');
  });

  it('settles a submitted send once: a second finalize or fail writes nothing', async () => {
    const world = await routeWorld(database, privy);
    const store = storeOf(world);
    const plan = await plannedOver(world);
    const { signed, signature } = await checkedAndSigned(world, plan, {
      token: 'SOL',
      amount: { value: '0.05', unit: 'token' },
    });
    await callsOf(world).submit(plan.proposalId, signed);
    await store.finalize(world.user.id, plan.proposalId, signature, 11n);
    await store.finalize(world.user.id, plan.proposalId, signature, 12n);
    const failure = { code: 'expired_unlanded', signature, slot: null };
    await store.fail(world.user.id, plan.proposalId, failure);
    const ledger = await getLedgerEntry(world.db, world.user.id, signature);
    expect([ledger?.status, ledger?.finalizedSlot]).toEqual(['finalized', '11']);
    const outcomes = (await auditOf(world)).filter((row) => row.kind === 'outcome');
    expect(outcomes.map((row) => row.data)).toEqual([
      { status: 'finalized', slot: '11', code: null },
    ]);
  });

  it('cancels only a pending send, under its row lock: a send claimed meanwhile is not_pending', async () => {
    const world = await routeWorld(database, privy);
    const store = storeOf(world);
    const plan = await plannedOver(world);
    const other = await plannedOver(world);
    const { signed } = await checkedAndSigned(world, plan, {
      token: 'SOL',
      amount: { value: '0.05', unit: 'token' },
    });
    // The claim lands between the step's read and its cancel.
    await callsOf(world).submit(plan.proposalId, signed);
    expect(await store.cancel(world.user.id, plan.proposalId)).toEqual({
      outcome: 'not_pending',
      status: 'submitted',
    });
    expect(await store.cancel(world.user.id, other.proposalId)).toEqual({ outcome: 'cancelled' });
    expect(await store.cancel(world.user.id, other.proposalId)).toEqual({
      outcome: 'not_pending',
      status: 'cancelled',
    });
  });

  it('answers a claim past the 10 minutes as expired, and one on a cancelled send as not claimable', async () => {
    const world = await routeWorld(database, privy);
    const store = storeOf(world);
    const plan = await plannedOver(world);
    const record = {
      finalizedHeight: null,
      signature: '5'.repeat(88),
      claimed: { messageHash: issued(1).messageHash, lastValidBlockHeight: 1n },
      approval: {
        method: 'passkey' as const,
        inputMint: plan.facts.mint,
        inputAmount: plan.facts.amount,
        outputMint: null,
        minOutputAmount: null,
        recipientAddress: world.recipient,
        maxFeeLamports: '1000000',
      },
      ledger: {
        signature: '5'.repeat(88),
        kind: 'send' as const,
        proposalId: plan.proposalId,
        status: 'submitted' as const,
        finalizedSlot: null,
        feeLamports: '5000',
        valuation: null,
        movements: [],
      },
    };
    await ageProposal(database, plan.proposalId, 11);
    expect(await store.claim(world.user.id, plan.proposalId, record)).toEqual({
      outcome: 'expired',
    });
    const fresh = await plannedOver(world);
    await store.cancel(world.user.id, fresh.proposalId);
    expect(await store.claim(world.user.id, fresh.proposalId, record)).toEqual({
      outcome: 'not_claimable',
    });
  });
});
