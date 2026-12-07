import { describe, expect, it } from 'vitest';
import type { ApiOutcome } from '@/features/auth/api-outcome';
import type { SendStatusResponse } from '../contract';
import type { SendAnswer } from '../send-api';
import { POLL_INTERVAL_MS, SUBMIT_TIMEOUT_MS } from '../send-state';
import {
  advance,
  apiOver,
  choiceOf,
  CONTEXT,
  controllerOver,
  land,
  until,
  walletSigner,
  WINDOW,
  type RecordedApi,
} from './controller-harness';
import { makeWorld, type World } from './server-world';

/** A send approved and followed, with the first chain read and the submit done. */
async function approvedSend(world: World, options: Parameters<typeof controllerOver>[1] = {}) {
  const harness = controllerOver(world, options);
  harness.controller.start(choiceOf(world), CONTEXT);
  await until(harness.controller, 'ready');
  const state = harness.controller.getState();
  const bound = state.phase === 'ready' ? state.send.lifeBound : -1n;
  harness.controller.approve(walletSigner(world));
  await until(harness.controller, 'confirming');
  return { ...harness, bound };
}

describe('after a signature: the RPC’s history window (N1)', () => {
  it('back after five minutes in the background with the send landed: sent', async () => {
    const world = await makeWorld();
    const { controller, time } = await approvedSend(world);
    land(world, controller);
    world.chain.heights.finalized += 750n;
    await advance(time, controller, 5 * 60_000);
    expect(controller.getState().phase).toBe('sent');
  });

  it('back after the window has passed with nothing found: couldn’t confirm, never "nothing left"', async () => {
    const world = await makeWorld();
    const { controller, time, bound, signed } = await approvedSend(world);
    world.chain.heights.finalized = bound + WINDOW + 1n;
    await advance(time, controller, POLL_INTERVAL_MS);
    const state = controller.getState();
    expect(state.phase).toBe('unconfirmed');
    expect(signed.recall(world.store.proposals.keys().next().value ?? '')?.verdict).toBeNull();
  });

  it('settles on the first conclusive reading inside the window, and remembers it', async () => {
    const world = await makeWorld();
    const { controller, time, bound, signed } = await approvedSend(world);
    world.chain.heights.finalized = bound + WINDOW;
    await advance(time, controller, POLL_INTERVAL_MS);
    const state = controller.getState();
    expect(state.phase === 'failed' && state.failure).toBe('expired_unlanded');
    const id = world.store.proposals.keys().next().value ?? '';
    expect(signed.recall(id)?.verdict).toBe('never');
    // The window passes: nothing reads again, and the outcome stands.
    world.chain.heights.finalized = bound + WINDOW * 3n;
    await advance(time, controller, POLL_INTERVAL_MS * 10);
    expect(controller.getState()).toBe(state);
  });

  it('on "couldn’t confirm", reads again on "Check again", and offers no fresh copy to tap', async () => {
    const world = await makeWorld();
    const api = apiOver(world);
    const { controller, time, bound } = await approvedSend(world, { api });
    world.chain.heights.finalized = bound + WINDOW + 1n;
    await advance(time, controller, POLL_INTERVAL_MS);
    expect(controller.getState().phase).toBe('unconfirmed');
    land(world, controller);
    controller.checkAgain();
    await until(controller, 'sent');
    expect(api.calls).not.toContain('reissue');
  });

  it('goes back to the form from "couldn’t confirm" only when the user says so', async () => {
    const world = await makeWorld();
    const { controller, time, bound } = await approvedSend(world);
    world.chain.heights.finalized = bound + WINDOW + 1n;
    await advance(time, controller, POLL_INTERVAL_MS * 5);
    expect(controller.getState().phase).toBe('unconfirmed');
    controller.reset();
    expect(controller.getState().phase).toBe('idle');
  });
});

describe('after a signature: one node, one moment (N2)', () => {
  it('waits while the status answer is behind the finalized point it is read with', async () => {
    const world = await makeWorld();
    const { controller, time, bound, reads } = await approvedSend(world);
    reads.statusBehind = 1n;
    world.chain.heights.finalized = bound + 1n;
    await advance(time, controller, POLL_INTERVAL_MS);
    expect(controller.getState().phase).toBe('confirming');
    reads.statusBehind = 0n;
    await advance(time, controller, POLL_INTERVAL_MS);
    const state = controller.getState();
    expect(state.phase === 'failed' && state.failure).toBe('expired_unlanded');
  });

  it('waits while the status comes from another node than the finalized point', async () => {
    const world = await makeWorld();
    const { controller, time, bound, reads } = await approvedSend(world);
    reads.statusSource = 'https://other.example.invalid/';
    world.chain.heights.finalized = bound + 1n;
    await advance(time, controller, POLL_INTERVAL_MS);
    expect(controller.getState().phase).toBe('confirming');
  });

  it('waits on a failed status read, and on a failed height read, past the bound', async () => {
    const world = await makeWorld();
    const { controller, time, bound, reads } = await approvedSend(world);
    world.chain.heights.finalized = bound + 1n;
    reads.statusFails = true;
    await advance(time, controller, POLL_INTERVAL_MS);
    expect(controller.getState().phase).toBe('confirming');
    reads.statusFails = false;
    reads.pointFails = true;
    await advance(time, controller, POLL_INTERVAL_MS);
    expect(controller.getState().phase).toBe('confirming');
  });

  it('never calls a landed, unfinalized transaction "never", however far the chain moves', async () => {
    const world = await makeWorld();
    const { controller, time, bound } = await approvedSend(world);
    const signature = world.store.proposals.values().next().value?.transactionSignature ?? '';
    world.chain.landed.set(signature, { state: 'pending' });
    world.chain.heights.finalized = bound + 1n;
    await advance(time, controller, POLL_INTERVAL_MS);
    expect(controller.getState().phase).toBe('confirming');
  });
});

/**
 * The routes, with a submit that reaches the server but whose answer never
 * comes back. `reached` holds the server's own submits, to wait on.
 */
function stalledSubmit(world: World): { api: RecordedApi; reached: Promise<unknown>[] } {
  const api = apiOver(world);
  const reached: Promise<unknown>[] = [];
  const never = new Promise<ApiOutcome<SendAnswer<SendStatusResponse>>>(() => undefined);
  const submit: RecordedApi['submit'] = (id, transaction) => {
    reached.push(api.submit(id, transaction));
    return never;
  };
  return { api: { ...api, submit }, reached };
}

describe('after a signature: reads start at once, and submit has a deadline (N4)', () => {
  it('reads the chain before the submit answers, and decides from it', async () => {
    const world = await makeWorld();
    const stalled = stalledSubmit(world);
    const { controller, time } = controllerOver(world, stalled.api);
    controller.start(choiceOf(world), CONTEXT);
    await until(controller, 'ready');
    controller.approve(walletSigner(world));
    await until(controller, 'confirming', 'submit');
    await Promise.all(stalled.reached);
    expect(controller.inFlight()).toEqual(['submit']);
    const state = controller.getState();
    expect(state.phase === 'confirming' && state.view).toBe('sending');
    land(world, controller);
    await advance(time, controller, POLL_INTERVAL_MS, 'submit');
    expect(controller.getState().phase).toBe('sent');
    expect(controller.inFlight()).toContain('submit');
  });

  it('stops waiting for a submit that never answers, and follows the send as unknown', async () => {
    const world = await makeWorld();
    const stalled = stalledSubmit(world);
    const { controller, time } = controllerOver(world, stalled.api);
    controller.start(choiceOf(world), CONTEXT);
    await until(controller, 'ready');
    controller.approve(walletSigner(world));
    await until(controller, 'confirming', 'submit');
    await Promise.all(stalled.reached);
    expect(world.chain.sent).toHaveLength(1);
    await advance(time, controller, SUBMIT_TIMEOUT_MS);
    expect(controller.inFlight()).toEqual([]);
    const state = controller.getState();
    expect(state.phase === 'confirming' && state.view).not.toBe('sending');
    land(world, controller);
    await advance(time, controller, POLL_INTERVAL_MS);
    expect(controller.getState().phase).toBe('sent');
  });
});
