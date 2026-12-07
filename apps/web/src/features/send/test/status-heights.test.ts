import { getBase64Encoder, getSignatureFromTransaction, getTransactionDecoder } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { ReissueResponse } from '../contract';
import { reissueSend } from '../server/reissue';
import { sendStatus } from '../server/status';
import { submitSend } from '../server/submit';
import { signWire } from './chain-fixtures';
import { planned } from './planned';
import { HEIGHT, LIFETIME, makeWorld, type World } from './server-world';

/**
 * A send planned at HEIGHT, reissued 50 blocks later (so its second copy
 * lives 50 blocks longer), and submitted on that second copy.
 */
async function claimedOnSecondCopy(world: World) {
  const plan = await planned(world);
  world.chain.heights.confirmed = HEIGHT + 50n;
  const reissued = await reissueSend(world.user, plan.proposalId, world.deps);
  if (!reissued.ok) throw new Error(reissued.body.error);
  const fresh = ReissueResponse.parse(reissued.value);
  const signed = await signWire(fresh.transaction, world.wallet);
  await submitSend(world.user, plan.proposalId, { transaction: signed }, world.deps);
  const signature = getSignatureFromTransaction(
    getTransactionDecoder().decode(getBase64Encoder().encode(signed)),
  );
  return { id: plan.proposalId, signature };
}

async function statusOf(world: World, id: string) {
  const result = await sendStatus(world.user, id, world.deps);
  if (!result.ok) throw new Error(result.body.error);
  return result.value.status;
}

/** Between the first copy's last valid height and the second's. */
const BETWEEN = HEIGHT + LIFETIME + 1n;

describe('sendStatus: which height decides that nothing can land', () => {
  it('uses the claimed copy’s height: past the first copy’s, still confirming', async () => {
    const world = await makeWorld();
    const { id } = await claimedOnSecondCopy(world);
    const claimed = world.store.proposals.get(id)?.claimed;
    expect(claimed?.lastValidBlockHeight).toBe(HEIGHT + 50n + LIFETIME);
    world.chain.heights.finalized = BETWEEN;
    expect(await statusOf(world, id)).toBe('submitted');
    world.chain.heights.finalized = HEIGHT + 50n + LIFETIME + 1n;
    expect(await statusOf(world, id)).toBe('failed');
  });

  it('without a recorded claim, uses the highest issued height, not the first', async () => {
    const world = await makeWorld();
    const { id } = await claimedOnSecondCopy(world);
    const stored = world.store.proposals.get(id);
    if (stored === undefined) throw new Error('no proposal');
    world.store.proposals.set(id, { ...stored, claimed: null });
    world.chain.heights.finalized = BETWEEN;
    expect(await statusOf(world, id)).toBe('submitted');
  });

  it('with no claim and nothing issued on record, never decides it failed', async () => {
    const world = await makeWorld();
    const { id } = await claimedOnSecondCopy(world);
    const stored = world.store.proposals.get(id);
    if (stored === undefined) throw new Error('no proposal');
    world.store.proposals.set(id, { ...stored, claimed: null });
    world.store.issued.set(id, []);
    world.chain.heights.finalized = HEIGHT + 10_000n;
    expect(await statusOf(world, id)).toBe('submitted');
    expect(world.logs.map((line) => line.event)).toContain('send.status_without_issued');
  });
});
