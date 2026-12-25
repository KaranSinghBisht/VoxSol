import { getBase64Encoder, getSignatureFromTransaction, getTransactionDecoder } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { cancelSend } from '../server/cancel';
import { sendStatus, STATUS_HISTORY_BLOCKS } from '../server/status';
import { submitSend } from '../server/submit';
import { planned, plannedAndSigned } from './planned';
import { HEIGHT, LIFETIME, makeWorld, NOW, type World } from './server-world';

async function submitted(world: World) {
  const { plan, signed } = await plannedAndSigned(world);
  await submitSend(world.user, plan.proposalId, { transaction: signed }, world.deps);
  const signature = getSignatureFromTransaction(
    getTransactionDecoder().decode(getBase64Encoder().encode(signed)),
  );
  return { id: plan.proposalId, signature };
}

async function statusOf(world: World, id: string) {
  const result = await sendStatus(world.user, id, world.deps);
  if (!result.ok) throw new Error(result.body.error);
  return result.value;
}

describe('sendStatus: a submitted send', () => {
  it('moves the proposal and the ledger to finalized once the chain has finalized it', async () => {
    const world = await makeWorld();
    const { id, signature } = await submitted(world);
    world.chain.statuses = [{ state: 'finalized', slot: 4_242n, failed: false }];
    expect(await statusOf(world, id)).toEqual({ status: 'finalized', signature, failure: null });
    expect(world.store.ledger[0]).toMatchObject({ status: 'finalized', slot: 4_242n });
    expect(world.store.audit.at(-1)?.kind).toBe('outcome');
  });

  it('records a transaction that landed and failed as failed, with only the fee paid', async () => {
    const world = await makeWorld();
    const { id, signature } = await submitted(world);
    world.chain.statuses = [{ state: 'finalized', slot: 4_242n, failed: true }];
    expect(await statusOf(world, id)).toEqual({
      status: 'failed',
      signature,
      failure: 'transaction_failed',
    });
    expect(world.store.ledger[0]?.status).toBe('failed');
  });

  it('says still confirming while the chain has it but has not finalized it', async () => {
    const world = await makeWorld();
    const { id, signature } = await submitted(world);
    world.chain.statuses = [{ state: 'pending' }];
    expect(await statusOf(world, id)).toEqual({ status: 'submitted', signature, failure: null });
  });

  it('says still confirming when it is not found but its blockhash can still land', async () => {
    const world = await makeWorld();
    const { id } = await submitted(world);
    world.chain.heights.finalized = HEIGHT + LIFETIME;
    expect((await statusOf(world, id)).status).toBe('submitted');
    expect(world.store.proposals.get(id)?.status).toBe('submitted');
  });

  it('fails a send whose blockhash expired without landing: nothing left the wallet', async () => {
    const world = await makeWorld();
    const { id, signature } = await submitted(world);
    world.chain.heights.finalized = HEIGHT + LIFETIME + 1n;
    expect(await statusOf(world, id)).toEqual({
      status: 'failed',
      signature,
      failure: 'expired_unlanded',
    });
    expect(world.store.ledger[0]?.status).toBe('failed');
  });

  it('reads once more before failing it, since it may have landed between the reads', async () => {
    const world = await makeWorld();
    const { id, signature } = await submitted(world);
    world.chain.heights.finalized = HEIGHT + LIFETIME + 1n;
    world.chain.statuses = [
      { state: 'not_found', contextSlot: 0n },
      { state: 'finalized', slot: 7n, failed: false },
    ];
    expect(await statusOf(world, id)).toEqual({ status: 'finalized', signature, failure: null });
  });

  it('never fails it on a "not found" from a node behind the finalized height: chain_unavailable', async () => {
    const world = await makeWorld();
    const { id } = await submitted(world);
    world.chain.heights.finalized = HEIGHT + LIFETIME + 1n;
    world.chain.statusBehind = 1n;
    expect(await sendStatus(world.user, id, world.deps)).toEqual({
      ok: false,
      body: { error: 'chain_unavailable' },
    });
    expect(world.store.proposals.get(id)?.status).toBe('submitted');
    expect(world.store.ledger[0]?.status).toBe('submitted');
    world.chain.statusBehind = 0n;
    expect((await statusOf(world, id)).failure).toBe('expired_unlanded');
  });

  it('past the history window, fails it only when the archive has no such transaction either', async () => {
    const world = await makeWorld();
    const { id, signature } = await submitted(world);
    world.chain.heights.finalized = HEIGHT + LIFETIME + STATUS_HISTORY_BLOCKS + 1n;
    world.chain.archive.set(signature, { state: 'finalized', slot: 77n, failed: false });
    expect(await statusOf(world, id)).toEqual({ status: 'finalized', signature, failure: null });
    expect(world.store.ledger[0]).toMatchObject({ status: 'finalized', slot: 77n });
    const other = await makeWorld();
    const unlanded = await submitted(other);
    other.chain.heights.finalized = HEIGHT + LIFETIME + STATUS_HISTORY_BLOCKS + 1n;
    expect((await statusOf(other, unlanded.id)).failure).toBe('expired_unlanded');
  });

  it('inside the history window, takes the status read alone as proof', async () => {
    const world = await makeWorld();
    const { id, signature } = await submitted(world);
    world.chain.heights.finalized = HEIGHT + LIFETIME + STATUS_HISTORY_BLOCKS;
    world.chain.archive.set(signature, { state: 'finalized', slot: 77n, failed: false });
    expect((await statusOf(world, id)).failure).toBe('expired_unlanded');
  });

  it('answers chain_unavailable when the RPC fails, and changes nothing', async () => {
    const world = await makeWorld();
    const { id } = await submitted(world);
    world.chain.signatureStatus = () => Promise.reject(new Error('down'));
    expect(await sendStatus(world.user, id, world.deps)).toEqual({
      ok: false,
      body: { error: 'chain_unavailable' },
    });
    expect(world.store.proposals.get(id)?.status).toBe('submitted');
  });
});

describe('sendStatus: before a submit', () => {
  it('reports pending, then expired once the 10 minutes are over', async () => {
    const world = await makeWorld();
    const plan = await planned(world);
    expect(await statusOf(world, plan.proposalId)).toEqual({
      status: 'pending',
      signature: null,
      failure: null,
    });
    world.now = NOW + 600_000;
    expect((await statusOf(world, plan.proposalId)).status).toBe('expired');
  });

  it('refuses another user’s proposal as not found', async () => {
    const world = await makeWorld();
    const plan = await planned(world);
    const stranger = { ...world.user, id: 'b0b00000-0000-4000-8000-000000000002' };
    expect(await sendStatus(stranger, plan.proposalId, world.deps)).toEqual({
      ok: false,
      body: { error: 'proposal_not_found' },
    });
  });
});

describe('cancelSend', () => {
  it('cancels a pending send, and answers the same when asked again', async () => {
    const world = await makeWorld();
    const plan = await planned(world);
    const cancelled = {
      ok: true,
      status: 200,
      value: { status: 'cancelled', signature: null, failure: null },
    };
    expect(await cancelSend(world.user, plan.proposalId, world.deps)).toEqual(cancelled);
    expect(await cancelSend(world.user, plan.proposalId, world.deps)).toEqual(cancelled);
    expect(world.store.audit.at(-1)).toMatchObject({
      kind: 'outcome',
      data: { status: 'cancelled' },
    });
  });

  it('refuses to cancel a send already submitted, and an unknown one', async () => {
    const world = await makeWorld();
    const { id } = await submitted(world);
    expect(await cancelSend(world.user, id, world.deps)).toEqual({
      ok: false,
      body: { error: 'not_pending' },
    });
    const unknown = '00000000-0000-4000-8000-0000000000ff';
    expect(await cancelSend(world.user, unknown, world.deps)).toEqual({
      ok: false,
      body: { error: 'proposal_not_found' },
    });
  });

  it('never says cancelled when the approval got there first', async () => {
    const world = await makeWorld();
    const plan = await planned(world);
    world.store.cancel = () => Promise.resolve({ outcome: 'not_pending', status: 'submitted' });
    expect(await cancelSend(world.user, plan.proposalId, world.deps)).toEqual({
      ok: false,
      body: { error: 'not_pending' },
    });
    // Another tab's Cancel got there first: that is what this one asked for too.
    world.store.cancel = () => Promise.resolve({ outcome: 'not_pending', status: 'cancelled' });
    expect(await cancelSend(world.user, plan.proposalId, world.deps)).toMatchObject({
      ok: true,
      value: { status: 'cancelled' },
    });
  });
});
