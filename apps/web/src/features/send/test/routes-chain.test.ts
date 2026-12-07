import { getLedgerEntry } from '@voxsol/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testPrivy, type TestPrivy } from '@/server/test/support/route-requests';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from '@/server/test/support/test-database';
import { OpenSendsResponse } from '../contract';
import {
  auditOf,
  callsOf,
  checkedAndSigned,
  planBody,
  plannedOver,
  routeWorld,
  storedStatus,
  type RouteWorld,
} from './route-world';
import { HEIGHT, LIFETIME } from './server-world';

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

const UNAVAILABLE = [502, { error: 'chain_unavailable' }];

/** A planned send the browser checked and signed, not yet submitted. */
async function signedSend(world: RouteWorld) {
  const plan = await plannedOver(world);
  const signed = await checkedAndSigned(world, plan, {
    token: 'SOL',
    amount: { value: '0.05', unit: 'token' },
  });
  return { plan, ...signed };
}

/** A send submitted and accepted by the node, not yet landed. */
async function submittedSend(world: RouteWorld) {
  const send = await signedSend(world);
  await callsOf(world).submit(send.plan.proposalId, send.signed);
  return send;
}

async function outcomes(world: RouteWorld) {
  return (await auditOf(world)).filter((row) => row.kind === 'outcome').map((row) => row.data);
}

describe('the chain answering unclear at each step: nothing is ever failed without proof', () => {
  it('plan: no answer from the RPC stores nothing', async () => {
    const world = await routeWorld(database, privy);
    world.chain.rpc.breakDown();
    expect(await callsOf(world).plan(planBody(world))).toEqual(UNAVAILABLE);
    const [, list] = await callsOf(world).list();
    expect(OpenSendsResponse.parse(list).sends).toEqual([]);
  });

  it('reissue: no answer records no transaction', async () => {
    const world = await routeWorld(database, privy);
    const plan = await plannedOver(world);
    world.chain.rpc.breakDown();
    expect(await callsOf(world).reissue(plan.proposalId)).toEqual(UNAVAILABLE);
    const simulations = (await auditOf(world)).filter((row) => row.kind === 'simulation');
    expect(simulations).toHaveLength(1);
  });

  it('submit: no height to check the blockhash by claims nothing and sends nothing', async () => {
    const world = await routeWorld(database, privy);
    const { plan, signed } = await signedSend(world);
    world.chain.blockHeight = () => Promise.reject(new Error('down'));
    expect(await callsOf(world).submit(plan.proposalId, signed)).toEqual(UNAVAILABLE);
    expect(await storedStatus(world, plan.proposalId)).toBe('pending');
    expect(world.chain.sent).toHaveLength(0);
  });

  it('submit: a send whose outcome is unknown stays submitted, never failed', async () => {
    for (const outcome of ['unknown', 'throws'] as const) {
      const world = await routeWorld(database, privy);
      world.chain.sendOutcome = outcome;
      const { plan, signed, signature } = await signedSend(world);
      expect(await callsOf(world).submit(plan.proposalId, signed)).toEqual([
        200,
        { status: 'submitted', signature, failure: null },
      ]);
      expect(await storedStatus(world, plan.proposalId)).toBe('submitted');
      expect(world.chain.sent).toHaveLength(1);
    }
  });

  it('submit: a refusal in preflight is failed at once, nothing having left the wallet', async () => {
    const world = await routeWorld(database, privy);
    world.chain.sendOutcome = 'rejected';
    const { plan, signed, signature } = await signedSend(world);
    expect(await callsOf(world).submit(plan.proposalId, signed)).toEqual([
      200,
      { status: 'failed', signature, failure: 'rejected' },
    ]);
    const ledger = await getLedgerEntry(world.db, world.user.id, signature);
    expect([ledger?.status, ledger?.feeLamports]).toEqual(['failed', '0']);
    expect(await outcomes(world)).toEqual([{ status: 'failed', slot: null, code: 'rejected' }]);
  });

  it('status: no answer, or a send that can still land, stays submitted', async () => {
    const world = await routeWorld(database, privy);
    const { plan } = await submittedSend(world);
    const calls = callsOf(world);
    world.chain.heights.finalized = HEIGHT + LIFETIME;
    expect((await calls.status(plan.proposalId))[1]).toMatchObject({ status: 'submitted' });
    world.chain.statusFails = true;
    expect(await calls.status(plan.proposalId)).toEqual(UNAVAILABLE);
    world.chain.statusFails = false;
    world.chain.heights.finalized = HEIGHT + LIFETIME + 1n;
    world.chain.statusBehind = 1n;
    expect(await calls.status(plan.proposalId)).toEqual(UNAVAILABLE);
    expect(await storedStatus(world, plan.proposalId)).toBe('submitted');
    expect(await outcomes(world)).toEqual([]);
  });

  it('status: past its last valid height and not found, it is failed with its ledger, once', async () => {
    const world = await routeWorld(database, privy);
    const { plan, signature } = await submittedSend(world);
    world.chain.heights.finalized = HEIGHT + LIFETIME + 1n;
    const failed = [200, { status: 'failed', signature, failure: 'expired_unlanded' }];
    expect(await callsOf(world).status(plan.proposalId)).toEqual(failed);
    expect(await callsOf(world).status(plan.proposalId)).toEqual(failed);
    const ledger = await getLedgerEntry(world.db, world.user.id, signature);
    // Nothing left the wallet: no fee, no slot.
    expect([ledger?.status, ledger?.feeLamports, ledger?.finalizedSlot]).toEqual([
      'failed',
      '0',
      null,
    ]);
    expect(await outcomes(world)).toEqual([
      { status: 'failed', slot: null, code: 'expired_unlanded' },
    ]);
  });

  it('status: a send that landed and failed keeps its fee and its slot in the ledger', async () => {
    const world = await routeWorld(database, privy);
    const { plan, signature } = await submittedSend(world);
    world.chain.landed.set(signature, { state: 'finalized', slot: 4_242n, failed: true });
    expect(await callsOf(world).status(plan.proposalId)).toEqual([
      200,
      { status: 'failed', signature, failure: 'transaction_failed' },
    ]);
    const ledger = await getLedgerEntry(world.db, world.user.id, signature);
    expect([ledger?.status, ledger?.feeLamports, ledger?.finalizedSlot]).toEqual([
      'failed',
      '5000',
      '4242',
    ]);
  });

  it('list: lists a submitted send while the RPC is down, then settles it at the next read', async () => {
    const world = await routeWorld(database, privy);
    const { plan, signature } = await submittedSend(world);
    const calls = callsOf(world);
    world.chain.statusFails = true;
    const [status, body] = await calls.list();
    expect([status, OpenSendsResponse.parse(body).sends.map((send) => send.signature)]).toEqual([
      200,
      [signature],
    ]);
    expect(await storedStatus(world, plan.proposalId)).toBe('submitted');
    world.chain.statusFails = false;
    world.chain.landed.set(signature, { state: 'finalized', slot: 9n, failed: false });
    await calls.list();
    expect(await storedStatus(world, plan.proposalId)).toBe('finalized');
    expect((await getLedgerEntry(world.db, world.user.id, signature))?.status).toBe('finalized');
    expect((await callsOf(world).plan(planBody(world)))[0]).toBe(201);
  });
});
