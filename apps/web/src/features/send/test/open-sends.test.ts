import { getBase64Encoder, getSignatureFromTransaction, getTransactionDecoder } from '@solana/kit';
import { DbError } from '@voxsol/db';
import { describe, expect, it, vi } from 'vitest';
import { OpenSendsResponse, PlanRequest, SEND_STATUSES } from '../contract';
import { cancelSend } from '../server/cancel';
import { listOpenSends, MAX_SETTLED_PER_LIST, openSendOf } from '../server/open-sends';
import { planSend } from '../server/plan';
import { sendStatus } from '../server/status';
import { submitSend } from '../server/submit';
import { signWire } from './chain-fixtures';
import { planned, plannedAndSigned } from './planned';
import { HEIGHT, LIFETIME, makeWorld, PRICES, sendIntent, type World } from './server-world';

async function openSends(world: World) {
  const result = await listOpenSends(world.user, world.deps);
  if (!result.ok) throw new Error(result.body.error);
  return OpenSendsResponse.parse(result.value).sends;
}

function signatureOf(signed: string): string {
  return getSignatureFromTransaction(
    getTransactionDecoder().decode(getBase64Encoder().encode(signed)),
  );
}

async function submitted(world: World) {
  const { plan, signed } = await plannedAndSigned(world);
  await submitSend(world.user, plan.proposalId, { transaction: signed }, world.deps);
  const signature = getSignatureFromTransaction(
    getTransactionDecoder().decode(getBase64Encoder().encode(signed)),
  );
  return { id: plan.proposalId, signature };
}

describe('GET /api/sends: the open sends', () => {
  it('lists a pending send with its facts and its plan’s prices, and nothing to follow', async () => {
    const world = await makeWorld();
    const plan = await planned(world);
    expect(await openSends(world)).toEqual([
      {
        proposalId: plan.proposalId,
        status: 'pending',
        expiresAt: plan.expiresAt,
        facts: { token: 'SOL', amount: '50000000', recipient: world.contact.address },
        prices: { usdPrices: { SOL: 80, USDC: 1, USDT: 1 }, inrPerUsd: 90 },
        signature: null,
        lastValidBlockHeight: null,
      },
    ]);
  });

  it('lists a submitted send with the claimed signature and last valid height', async () => {
    const world = await makeWorld();
    const { id, signature } = await submitted(world);
    const [open] = await openSends(world);
    expect(open).toMatchObject({
      proposalId: id,
      status: 'submitted',
      signature,
      lastValidBlockHeight: String(HEIGHT + LIFETIME),
    });
  });

  it('lists a send in every status something can still happen in, and in no other', async () => {
    const world = await makeWorld();
    const { id } = await submitted(world);
    const send = await world.store.findProposal(world.user.id, id);
    if (send === null) throw new Error('no send');
    const listed = SEND_STATUSES.filter(
      (status) => openSendOf({ ...send, status }, world.now) !== null,
    );
    expect(listed).toEqual(['pending', 'approved', 'submitted']);
    const over = send.expiresAt.getTime();
    expect(openSendOf({ ...send, status: 'pending' }, over)).toBeNull();
    expect(openSendOf({ ...send, status: 'submitted' }, over)?.status).toBe('submitted');
  });

  it('leaves out sends past their time, cancelled or settled, newest first otherwise', async () => {
    const world = await makeWorld();
    const old = await planned(world);
    world.now += 11 * 60_000;
    world.prices = { ...PRICES, pricedAt: world.now - 5_000 };
    const cancelled = await planned(world);
    await cancelSend(world.user, cancelled.proposalId, world.deps);
    const fresh = await planned(world);
    expect((await openSends(world)).map((send) => send.proposalId)).toEqual([fresh.proposalId]);
    expect(old.proposalId).not.toBe(fresh.proposalId);
  });

  it('answers unavailable when the database is down', async () => {
    const world = await makeWorld();
    world.store.broken = true;
    const result = await listOpenSends(world.user, world.deps);
    expect(result.ok ? null : result.body.error).toBe('unavailable');
  });
});

describe('POST /api/sends while a send is on its way', () => {
  it('refuses a new plan with send_in_flight, and plans again once it has settled', async () => {
    const world = await makeWorld();
    const { id } = await submitted(world);
    const input = PlanRequest.parse(sendIntent(world, { value: '0.05', unit: 'token' }, 'SOL'));
    const refused = await planSend(world.user, input, world.deps);
    expect(refused.ok ? null : refused.body).toEqual({ error: 'send_in_flight' });
    world.chain.statuses = [{ state: 'finalized', slot: 4_242n, failed: false }];
    await sendStatus(world.user, id, world.deps);
    const again = await planSend(world.user, input, world.deps);
    expect(again.ok).toBe(true);
  });

  it('settles one the chain has decided and nobody asked about, and plans the next', async () => {
    const world = await makeWorld();
    const { id } = await submitted(world);
    world.chain.statuses = [{ state: 'finalized', slot: 4_242n, failed: false }];
    const input = PlanRequest.parse(sendIntent(world, { value: '0.05', unit: 'token' }, 'SOL'));
    expect((await planSend(world.user, input, world.deps)).ok).toBe(true);
    expect(world.store.proposals.get(id)?.status).toBe('finalized');
    expect(world.store.ledger[0]).toMatchObject({ status: 'finalized', slot: 4_242n });
  });

  it('refuses when the chain can’t say, and decides nothing', async () => {
    const world = await makeWorld();
    const { id } = await submitted(world);
    world.chain.signatureStatus = () => Promise.reject(new Error('down'));
    const input = PlanRequest.parse(sendIntent(world, { value: '0.05', unit: 'token' }, 'SOL'));
    const refused = await planSend(world.user, input, world.deps);
    expect(refused.ok ? null : refused.body).toEqual({ error: 'send_in_flight' });
    expect(world.store.proposals.get(id)?.status).toBe('submitted');
    expect(world.logs).toContainEqual({
      event: 'send.settle_skipped',
      fields: { step: 'send_plan', error: expect.any(String) as string },
    });
  });

  it('settles a submitted send nobody followed at the next list, so a new plan goes through', async () => {
    const world = await makeWorld();
    const { id } = await submitted(world);
    world.chain.statuses = [{ state: 'finalized', slot: 4_242n, failed: false }];
    expect((await openSends(world)).map((send) => [send.proposalId, send.status])).toEqual([
      [id, 'submitted'],
    ]);
    expect(world.store.proposals.get(id)?.status).toBe('finalized');
    expect(world.store.ledger[0]).toMatchObject({ status: 'finalized', slot: 4_242n });
    expect(await openSends(world)).toEqual([]);
    const input = PlanRequest.parse(sendIntent(world, { value: '0.05', unit: 'token' }, 'SOL'));
    expect((await planSend(world.user, input, world.deps)).ok).toBe(true);
  });

  it(`settles at most ${String(MAX_SETTLED_PER_LIST)} sends a list, the rest at the next`, async () => {
    const world = await makeWorld();
    // Three on their way at once: only rows from before the one-in-flight rule can be.
    world.store.ignoreInFlight = true;
    const plans = [await planned(world), await planned(world), await planned(world)];
    for (const plan of plans) {
      const signed = await signWire(plan.transaction, world.wallet);
      await submitSend(world.user, plan.proposalId, { transaction: signed }, world.deps);
      world.chain.landed.set(signatureOf(signed), { state: 'finalized', slot: 9n, failed: false });
    }
    const statuses = () => plans.map((plan) => world.store.proposals.get(plan.proposalId)?.status);
    await openSends(world);
    expect(statuses().filter((status) => status === 'finalized')).toHaveLength(
      MAX_SETTLED_PER_LIST,
    );
    await openSends(world);
    expect(statuses()).toEqual(['finalized', 'finalized', 'finalized']);
  });

  it('still lists a submitted send when the RPC gives no answer, and decides nothing', async () => {
    const world = await makeWorld();
    const { id } = await submitted(world);
    world.chain.signatureStatus = () => Promise.reject(new Error('down'));
    expect((await openSends(world)).map((send) => send.proposalId)).toEqual([id]);
    expect(world.store.proposals.get(id)?.status).toBe('submitted');
    expect(world.logs.map((line) => line.event)).toContain('send.settle_skipped');
  });

  it('still lists it when its outcome can’t be stored, and says why in the log', async () => {
    const world = await makeWorld();
    const { id } = await submitted(world);
    world.chain.statuses = [{ state: 'finalized', slot: 4_242n, failed: false }];
    vi.spyOn(world.store, 'finalize').mockRejectedValue(new DbError('invalid_input'));
    expect((await openSends(world)).map((send) => send.proposalId)).toEqual([id]);
    expect(world.logs).toContainEqual({
      event: 'send.settle_skipped',
      fields: { step: 'open_sends', error: 'DbError (invalid_input)' },
    });
  });

  it('still plans while other sends are only pending', async () => {
    const world = await makeWorld();
    await planned(world);
    await planned(world);
    const input = PlanRequest.parse(sendIntent(world, { value: '0.05', unit: 'token' }, 'SOL'));
    expect((await planSend(world.user, input, world.deps)).ok).toBe(true);
  });
});
