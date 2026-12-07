import { createHash, randomUUID } from 'node:crypto';
import {
  getLedgerEntry,
  listIssuedTransactions,
  saveIdempotentAnswer,
  verifyAuditChain,
} from '@voxsol/db';
import { TOKENS } from '@voxsol/intents/tokens';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testPrivy, type TestPrivy } from '@/server/test/support/route-requests';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from '@/server/test/support/test-database';
import { OpenSendsResponse, PlanResponse } from '../contract';
import { TOKEN_ACCOUNT_RENT } from './chain-fixtures';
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

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

/** Plans, checks in the browser's way, signs, submits; then the chain finalizes it and status settles it. */
async function sendToFinal(world: RouteWorld, value: string, token: 'SOL' | 'USDC') {
  const calls = callsOf(world);
  const plan = await plannedOver(world, value, token);
  const { signed, signature } = await checkedAndSigned(world, plan, {
    token,
    amount: { value, unit: 'token' },
  });
  expect(await calls.submit(plan.proposalId, signed)).toEqual([
    200,
    { status: 'submitted', signature, failure: null },
  ]);
  expect(world.chain.sent).toEqual([signed]);
  expect(await calls.status(plan.proposalId)).toEqual([
    200,
    { status: 'submitted', signature, failure: null },
  ]);
  world.chain.landed.set(signature, { state: 'finalized', slot: 4_242n, failed: false });
  expect(await calls.status(plan.proposalId)).toEqual([
    200,
    { status: 'finalized', signature, failure: null },
  ]);
  return { plan, signature };
}

/** Every entry the send wrote to the chain of the user's audit log, in order, all about this proposal. */
async function expectSendAudit(world: RouteWorld, plan: PlanResponse, signature: string) {
  const audit = await auditOf(world);
  const mine = audit.filter((row) => row.proposal_id === plan.proposalId);
  expect(mine.map((row) => row.kind)).toEqual([
    'intent',
    'simulation',
    'approval',
    'signature',
    'outcome',
  ]);
  const [issued] = await listIssuedTransactions(world.db, world.user.id, plan.proposalId);
  expect(mine[1]?.data.messageHash).toBe(issued?.messageHash);
  expect(mine[2]?.data).toMatchObject({
    method: 'passkey',
    inputMint: plan.facts.mint,
    inputAmount: plan.facts.amount,
    recipientAddress: world.recipient,
  });
  expect(mine[3]?.data).toEqual({ signature });
  expect(mine[4]?.data).toEqual({ status: 'finalized', slot: '4242', code: null });
  expect(await verifyAuditChain(world.db, world.user.id)).toMatchObject({ ok: true });
}

describe('sending SOL to a contact, end to end through the routes', () => {
  it('plans, passes the browser’s check, submits once, and settles as final with its ledger and audit', async () => {
    const world = await routeWorld(database, privy);
    const { plan, signature } = await sendToFinal(world, '0.05', 'SOL');
    expect(plan.facts).toMatchObject({ token: 'SOL', amount: '50000000', opensAccount: false });
    expect(plan.valuation).toMatchObject({ currency: 'INR', value: '360.00', inrPerUsd: 90 });
    expect(await storedStatus(world, plan.proposalId)).toBe('finalized');
    const ledger = await getLedgerEntry(world.db, world.user.id, signature);
    expect(ledger).toMatchObject({
      kind: 'send',
      proposalId: plan.proposalId,
      status: 'finalized',
      finalizedSlot: '4242',
      feeLamports: '5000',
    });
    expect(ledger?.movements).toEqual([
      expect.objectContaining({ direction: 'out', mint: TOKENS.SOL.mint, amount: '50000000' }),
    ]);
    await expectSendAudit(world, plan, signature);
    const [listed, body] = await callsOf(world).list();
    expect([listed, OpenSendsResponse.parse(body).sends]).toEqual([200, []]);
  });
});

describe('sending USDC to a wallet that has no USDC account yet', () => {
  it('opens the account, says what it costs, and records the deposit in the ledger', async () => {
    const world = await routeWorld(database, privy, {
      token: 'USDC',
      amount: 2_000_000n,
      recipientHasTokenAccount: false,
    });
    const { plan, signature } = await sendToFinal(world, '2', 'USDC');
    expect(plan.facts).toMatchObject({
      token: 'USDC',
      amount: '2000000',
      opensAccount: true,
      accountDeposit: String(TOKEN_ACCOUNT_RENT),
    });
    const ledger = await getLedgerEntry(world.db, world.user.id, signature);
    expect(ledger?.status).toBe('finalized');
    expect(ledger?.movements.map((each) => [each.mint, each.amount])).toEqual([
      [TOKENS.USDC.mint, '2000000'],
      [TOKENS.SOL.mint, String(TOKEN_ACCOUNT_RENT)],
    ]);
    await expectSendAudit(world, plan, signature);
  });
});

describe('the plan’s idempotency key', () => {
  it('answers a retry with the same key with the proposal already stored, never a second one', async () => {
    const world = await routeWorld(database, privy);
    const calls = callsOf(world);
    const key = randomUUID();
    const [first, body] = await calls.plan(planBody(world), key);
    const [again, replayed] = await calls.plan(planBody(world), key);
    expect([first, again]).toEqual([201, 201]);
    expect(replayed).toEqual(body);
    const [, list] = await calls.list();
    expect(OpenSendsResponse.parse(list).sends).toHaveLength(1);
  });

  it('sends the first answer when another request with the key commits first, and keeps one proposal', async () => {
    const world = await routeWorld(database, privy);
    const calls = callsOf(world);
    const key = randomUUID();
    const body = planBody(world);
    const first = { proposalId: randomUUID(), stored: 'first' };
    world.whilePlanning = async () => {
      world.whilePlanning = undefined;
      const requestHash = createHash('sha256').update(JSON.stringify(body)).digest('hex');
      const lookup = { key, route: 'sends.plan', requestHash };
      await saveIdempotentAnswer(world.db, world.user.id, lookup, { status: 201, body: first });
    };
    expect(await calls.plan(body, key)).toEqual([201, first]);
    const [, list] = await calls.list();
    expect(OpenSendsResponse.parse(list).sends).toEqual([]);
  });

  it('refuses a plan without one', async () => {
    const world = await routeWorld(database, privy);
    expect(await callsOf(world).plan(planBody(world), null)).toEqual([
      400,
      { error: 'invalid_request' },
    ]);
  });
});
