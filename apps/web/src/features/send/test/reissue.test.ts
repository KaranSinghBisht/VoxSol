import { describe, expect, it } from 'vitest';
import { ReissueResponse } from '../contract';
import { recipientTokenAccountOf } from '../server/accounts';
import { MAX_ISSUED_PER_PROPOSAL, reissueSend } from '../server/reissue';
import { submitSend } from '../server/submit';
import { signWire } from './chain-fixtures';
import { planned } from './planned';
import { makeWorld, NOW, type World } from './server-world';

async function reissued(world: World, id: string) {
  const result = await reissueSend(world.user, id, world.deps);
  if (!result.ok) throw new Error(result.body.error);
  return ReissueResponse.parse(result.value);
}

describe('reissueSend', () => {
  it('builds the same send on a fresh blockhash, checks it, and records it as issued', async () => {
    const world = await makeWorld();
    const plan = await planned(world);
    const fresh = await reissued(world, plan.proposalId);
    expect(fresh.transaction).not.toBe(plan.transaction);
    expect(fresh.facts).toEqual(plan.facts);
    expect(world.store.issued.get(plan.proposalId)).toHaveLength(2);
    expect(world.store.audit.map((row) => row.kind)).toEqual([
      'intent',
      'simulation',
      'simulation',
    ]);
  });

  it('lets the browser submit the fresh transaction', async () => {
    const world = await makeWorld();
    const plan = await planned(world);
    const fresh = await reissued(world, plan.proposalId);
    const signed = await signWire(fresh.transaction, world.wallet);
    const result = await submitSend(
      world.user,
      plan.proposalId,
      { transaction: signed },
      world.deps,
    );
    expect(result.ok && result.value.status).toBe('submitted');
  });

  it('refuses after the 10 minutes, and once the send is no longer pending, and builds nothing', async () => {
    const world = await makeWorld();
    const plan = await planned(world);
    const built = world.chain.blockhashes;
    world.now = NOW + 600_000;
    expect(await reissueSend(world.user, plan.proposalId, world.deps)).toEqual({
      ok: false,
      body: { error: 'expired' },
    });
    world.now = NOW;
    await world.store.cancel(world.user.id, plan.proposalId);
    expect(await reissueSend(world.user, plan.proposalId, world.deps)).toEqual({
      ok: false,
      body: { error: 'not_pending' },
    });
    expect(world.chain.blockhashes).toBe(built);
  });

  it('refuses a person whose wallet is gone, or who has not agreed to the terms', async () => {
    const world = await makeWorld();
    const plan = await planned(world);
    const walletless = { ...world.user, wallet: null };
    expect(await reissueSend(walletless, plan.proposalId, world.deps)).toEqual({
      ok: false,
      body: { error: 'wrong_wallet' },
    });
    const stranger = { ...world.user, onboarded: false };
    expect(await reissueSend(stranger, plan.proposalId, world.deps)).toEqual({
      ok: false,
      body: { error: 'onboarding_required' },
    });
  });

  it('stops after MAX_ISSUED_PER_PROPOSAL transactions', async () => {
    const world = await makeWorld();
    const plan = await planned(world);
    for (let issued = 1; issued < MAX_ISSUED_PER_PROPOSAL; issued += 1) {
      await reissued(world, plan.proposalId);
    }
    expect(await reissueSend(world.user, plan.proposalId, world.deps)).toEqual({
      ok: false,
      body: { error: 'reissue_limit' },
    });
  });

  it('answers the database’s refusal when another request got there first', async () => {
    for (const outcome of ['reissue_limit', 'not_pending', 'expired'] as const) {
      const world = await makeWorld();
      const plan = await planned(world);
      world.store.recordReissue = () => Promise.resolve(outcome);
      const result = await reissueSend(world.user, plan.proposalId, world.deps);
      expect(result.ok ? null : result.body).toEqual({ error: outcome });
    }
  });

  it('refuses when the contact was removed or now has another address', async () => {
    const world = await makeWorld();
    const plan = await planned(world);
    world.store.book = { change: 4, contacts: [] };
    expect(await reissueSend(world.user, plan.proposalId, world.deps)).toEqual({
      ok: false,
      body: { error: 'contact_changed' },
    });
    world.store.book = {
      change: 5,
      contacts: [{ ...world.contact, address: world.wallet.address }],
    };
    expect(await reissueSend(world.user, plan.proposalId, world.deps)).toEqual({
      ok: false,
      body: { error: 'contact_changed' },
    });
  });

  it('screens again: a recipient listed since the plan is refused', async () => {
    const world = await makeWorld();
    const plan = await planned(world);
    world.listed.add(world.contact.address);
    expect(await reissueSend(world.user, plan.proposalId, world.deps)).toEqual({
      ok: false,
      body: { error: 'recipient_blocked' },
    });
  });

  it('screens the token account the tokens go into as well', async () => {
    const world = await makeWorld({ token: 'USDC', amount: 5_000_000n });
    const plan = await planned(world, '5', 'USDC');
    const paidInto = await recipientTokenAccountOf(world.contact.address, 'USDC');
    expect(paidInto).not.toBeNull();
    world.listed.add(String(paidInto));
    expect(await reissueSend(world.user, plan.proposalId, world.deps)).toEqual({
      ok: false,
      body: { error: 'recipient_blocked' },
    });
  });
});
