import { createHash, randomUUID } from 'node:crypto';
import { getBase58Decoder, getBase64Encoder } from '@solana/kit';
import { getLedgerEntry, saveIdempotentAnswer } from '@voxsol/db';
import { TOKENS } from '@voxsol/intents/tokens';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testPrivy, type TestPrivy } from '@/server/test/support/route-requests';
import {
  DATABASE_START_TIMEOUT_MS,
  startTestDatabase,
  type TestDatabase,
} from '@/server/test/support/test-database';
import { OpenSwapsResponse } from '../contract';
import { AMOUNT, MINIMUM, PROMISED, QUOTED } from './swap-fixtures';
import {
  checkedAndSigned,
  parseStatus,
  plannedSwap,
  swapAuditOf,
  swapBody,
  swapCallsOf,
  swapRouteWorld,
  type SwapRouteWorld,
} from './swap-route-world';
import { landedOf } from './swap-world';

let database: TestDatabase;
let privy: TestPrivy;

beforeAll(async () => {
  [database, privy] = await Promise.all([startTestDatabase(), testPrivy()]);
}, DATABASE_START_TIMEOUT_MS);

afterAll(async () => {
  await database.stop();
});

/** The wire as it landed: the gas sponsor's slot (the first) filled, as Jupiter's sponsor signs it. */
function sponsorSigned(wire: string): { wire: string; id: string } {
  const bytes = Uint8Array.from(getBase64Encoder().encode(wire));
  bytes.fill(7, 1, 65);
  return {
    wire: Buffer.from(bytes).toString('base64'),
    id: getBase58Decoder().decode(bytes.subarray(1, 65)),
  };
}

const SLOT = 400_999_000n;

async function expectAudit(world: SwapRouteWorld, signature: string) {
  const audit = await swapAuditOf(world);
  expect(audit.map((row) => row.kind)).toEqual([
    'intent',
    'simulation',
    'approval',
    'signature',
    'outcome',
  ]);
  expect(audit[2]?.data).toEqual({
    method: 'passkey',
    inputMint: TOKENS.USDC.mint,
    inputAmount: AMOUNT.toString(),
    outputMint: TOKENS.USDT.mint,
    minOutputAmount: PROMISED.toString(),
    recipientAddress: null,
    maxFeeLamports: '1000000',
  });
  expect(audit[3]?.data).toEqual({ signature });
  expect(audit[4]?.data).toEqual({ status: 'finalized', slot: SLOT.toString(), code: null });
}

function legsOf(entry: Awaited<ReturnType<typeof getLedgerEntry>>) {
  return entry?.movements.map((each) => [each.direction, each.mint, each.amount]);
}

describe('a swap the wallet pays for, end to end over the routes', () => {
  it('takes a submit from a tab loaded before the approved minimum was sent', async () => {
    const world = await swapRouteWorld(database, privy);
    const calls = swapCallsOf(world);
    const plan = await plannedSwap(world);
    const { signed, signature } = await checkedAndSigned(world, plan);
    world.jupiter.execute = {
      status: 200,
      body: { status: 'Success', code: 0, signature, slot: SLOT.toString() },
    };
    const [status, body] = await calls.submit(plan.proposalId, signed, null);
    expect([status, parseStatus(body)]).toEqual([
      200,
      { status: 'submitted', signature, transactionId: signature, failure: null },
    ]);
  });

  it('plans, passes the browser’s check, submits once, lands, and is final with its ledger entry', async () => {
    const world = await swapRouteWorld(database, privy);
    const calls = swapCallsOf(world);
    const plan = await plannedSwap(world);
    expect(plan.facts).toMatchObject({ payer: 'wallet', minimum: MINIMUM.toString() });
    const { signed, signature } = await checkedAndSigned(world, plan);
    world.jupiter.execute = {
      status: 200,
      body: { status: 'Success', code: 0, signature, slot: SLOT.toString() },
    };
    const [status, body] = await calls.submit(plan.proposalId, signed);
    expect([status, parseStatus(body)]).toEqual([
      200,
      { status: 'submitted', signature, transactionId: signature, failure: null },
    ]);
    expect(world.jupiter.executed).toEqual([{ signedTransaction: signed, requestId: 'req-1' }]);
    world.chain.base.landed.set(signature, { state: 'finalized', slot: SLOT, failed: false });
    world.chain.transactions.set(signature, await landedOf(world, signed, { slot: SLOT }));
    const [, final] = await calls.status(plan.proposalId);
    expect(parseStatus(final)).toEqual({
      status: 'finalized',
      signature,
      transactionId: signature,
      failure: null,
    });
    const entry = await getLedgerEntry(world.db, world.user.id, signature);
    expect(entry).toMatchObject({ kind: 'swap', status: 'finalized', feeLamports: '5000' });
    expect(legsOf(entry)).toEqual([
      ['out', TOKENS.USDC.mint, AMOUNT.toString()],
      ['in', TOKENS.USDT.mint, QUOTED.toString()],
    ]);
    await expectAudit(world, signature);
  });
});

describe('a swap Jupiter’s gas sponsor pays for, end to end over the routes', () => {
  it('is found by the wallet’s own signature and recorded under the transaction’s ID, fee 0', async () => {
    const world = await swapRouteWorld(database, privy, { payer: 'jupiter' });
    const calls = swapCallsOf(world);
    const plan = await plannedSwap(world);
    expect(plan.facts).toMatchObject({ payer: 'jupiter', networkFee: '0' });
    const { signed, signature } = await checkedAndSigned(world, plan);
    const landed = sponsorSigned(signed);
    world.jupiter.execute = {
      status: 200,
      body: { status: 'Success', code: 0, signature: landed.id, slot: SLOT.toString() },
    };
    const [, body] = await calls.submit(plan.proposalId, signed);
    expect(parseStatus(body)).toMatchObject({ signature, transactionId: landed.id });
    world.chain.transactions.set(landed.id, await landedOf(world, landed.wire, { slot: SLOT }));
    world.chain.listing = [{ signature: landed.id, slot: SLOT, err: null, blockTime: null }];
    const [, final] = await calls.status(plan.proposalId);
    expect(parseStatus(final)).toMatchObject({ status: 'finalized', transactionId: landed.id });
    const entry = await getLedgerEntry(world.db, world.user.id, landed.id);
    expect(entry).toMatchObject({ kind: 'swap', status: 'finalized', feeLamports: '0' });
    expect(legsOf(entry)).toEqual([
      ['out', TOKENS.USDC.mint, AMOUNT.toString()],
      ['in', TOKENS.USDT.mint, QUOTED.toString()],
    ]);
    await expectAudit(world, signature);
  });
});

describe('the plan’s idempotency key', () => {
  it('answers a retry with the same key with the proposal already stored, never a second', async () => {
    const world = await swapRouteWorld(database, privy);
    const calls = swapCallsOf(world);
    const key = randomUUID();
    const [first, body] = await calls.plan(swapBody(world), key);
    const [again, replayed] = await calls.plan(swapBody(world), key);
    expect([first, again]).toEqual([201, 201]);
    expect(replayed).toEqual(body);
    expect(world.jupiter.requestIds).toEqual(['req-1']);
    const [, list] = await calls.list();
    expect(OpenSwapsResponse.parse(list).swaps).toHaveLength(1);
  });

  it('sends the first answer when another request with the key committed first', async () => {
    const world = await swapRouteWorld(database, privy);
    const key = randomUUID();
    const body = swapBody(world);
    const first = { proposalId: randomUUID(), stored: 'first' };
    const requestHash = createHash('sha256').update(JSON.stringify(body)).digest('hex');
    const lookup = { key, route: 'swaps.plan', requestHash };
    await saveIdempotentAnswer(world.db, world.user.id, lookup, { status: 201, body: first });
    expect(await swapCallsOf(world).plan(body, key)).toEqual([201, first]);
    expect(world.jupiter.requestIds).toEqual([]);
  });

  it('refuses a plan without one', async () => {
    const world = await swapRouteWorld(database, privy);
    expect(await swapCallsOf(world).plan(swapBody(world), null)).toEqual([
      400,
      { error: 'invalid_request' },
    ]);
  });
});
