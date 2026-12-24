import { describe, expect, it } from 'vitest';
import { ok, unavailable } from '@/features/auth/api-outcome';
import { OpenSendsResponse, type OpenSendJson } from '../contract';
import { POLL_INTERVAL_MS } from '../send-state';
import { pageSignedMemory } from '../signed-memory';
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

/** A send signed and submitted in one tab, which then reloads: the memory outlives the page. */
async function submittedThenReload(world: World) {
  const signed = pageSignedMemory();
  const first = controllerOver(world, { signed });
  first.controller.start(choiceOf(world), CONTEXT);
  await until(first.controller, 'ready');
  const state = first.controller.getState();
  const bound = state.phase === 'ready' ? state.send.lifeBound : -1n;
  first.controller.approve(walletSigner(world));
  await until(first.controller, 'confirming');
  first.controller.dispose();
  return { signed, bound };
}

const contact = (world: World) => ({ name: world.contact.name, address: world.contact.address });

describe('a reload with a submitted send', () => {
  it('follows it again on its own RPC, with its own bound, until sent', async () => {
    const world = await makeWorld();
    const { signed, bound } = await submittedThenReload(world);
    const { controller, time } = controllerOver(world, { signed });
    controller.resume();
    await until(controller, 'confirming');
    const state = controller.getState();
    if (state.phase !== 'confirming') throw new Error(state.phase);
    expect([state.target.ownSignature, state.target.lifeBound, state.target.send]).toEqual([
      true,
      bound,
      null,
    ]);
    land(world, controller);
    await advance(time, controller, POLL_INTERVAL_MS);
    expect(controller.getState().phase).toBe('sent');
  });

  it('can still prove "nothing left" inside the window, for a signature this browser made', async () => {
    const world = await makeWorld();
    const { signed, bound } = await submittedThenReload(world);
    world.chain.heights.finalized = bound + 1n;
    const { controller } = controllerOver(world, { signed });
    controller.resume();
    await until(controller, 'failed');
    const state = controller.getState();
    expect(state.phase === 'failed' && state.failure).toBe('expired_unlanded');
  });

  it('keeps a verdict reached before the reload, even once the window has passed', async () => {
    const world = await makeWorld();
    const { signed, bound } = await submittedThenReload(world);
    const id = world.store.proposals.keys().next().value ?? '';
    const record = signed.recall(id);
    if (record === null) throw new Error('not remembered');
    signed.remember(id, { ...record, verdict: 'never' });
    world.chain.heights.finalized = bound + WINDOW * 5n;
    const { controller } = controllerOver(world, { signed });
    controller.resume();
    await until(controller, 'failed');
  });

  it('on another device, can’t prove what it didn’t sign: couldn’t confirm, never "nothing left"', async () => {
    const world = await makeWorld();
    const { bound } = await submittedThenReload(world);
    world.chain.heights.finalized = bound + 1n;
    const { controller } = controllerOver(world);
    controller.resume();
    await until(controller, 'unconfirmed');
    const state = controller.getState();
    expect(state.phase === 'unconfirmed' && state.target.ownSignature).toBe(false);
  });

  it('refuses a second send while it is on its way, from any tab', async () => {
    const world = await makeWorld();
    await submittedThenReload(world);
    const api = apiOver(world);
    const { controller } = controllerOver(world, { api });
    controller.start(choiceOf(world), CONTEXT);
    await until(controller, 'refused');
    expect(controller.getState()).toEqual({
      phase: 'refused',
      refusal: { kind: 'server', error: { error: 'send_in_flight' } },
    });
    expect(world.chain.sent).toHaveLength(1);
    expect(world.store.proposals.size).toBe(1);
  });
});

/** A send planned in this browser, left on the sheet, then the page reloads: the memory outlives it. */
async function plannedThenReload(world: World) {
  const signed = pageSignedMemory();
  const first = controllerOver(world, { signed });
  first.controller.start(choiceOf(world), CONTEXT);
  await until(first.controller, 'ready');
  // A reload ends the page without calling anything off.
  return { first, signed };
}

describe('a reload with a send waiting for approval', () => {
  it('offers it, and Review checks a fresh copy from scratch before the sheet', async () => {
    const world = await makeWorld();
    const { signed } = await plannedThenReload(world);
    const api = apiOver(world);
    const { controller } = controllerOver(world, { api, signed });
    controller.resume();
    await until(controller, 'waiting');
    const waiting = controller.getState();
    expect(waiting.phase === 'waiting' && waiting.waiting.amount).toBe(50_000_000n);
    controller.review(contact(world), 'en');
    await until(controller, 'ready');
    expect(api.calls).toEqual(['list', 'reissue']);
    const ready = controller.getState();
    expect(ready.phase === 'ready' && ready.send.preview.text).toMatch(/^You send 0\.05 SOL/u);
    controller.approve(walletSigner(world));
    await until(controller, 'confirming');
    expect(world.chain.sent).toHaveLength(1);
  });

  it('calls it off on Cancel, on the server too', async () => {
    const world = await makeWorld();
    const { signed } = await plannedThenReload(world);
    const { controller } = controllerOver(world, { signed });
    controller.resume();
    await until(controller, 'waiting');
    controller.cancel();
    await until(controller, 'cancelled');
    expect([...world.store.proposals.values()][0]?.status).toBe('cancelled');
  });

  it('refuses a review whose recipient isn’t the waiting send’s, and signs nothing', async () => {
    const world = await makeWorld();
    const { signed } = await plannedThenReload(world);
    const { controller } = controllerOver(world, { signed });
    controller.resume();
    await until(controller, 'waiting');
    const stranger = { name: 'Stranger', address: world.wallet.address };
    controller.review(stranger, 'en');
    await until(controller, 'refused');
    expect(controller.getState()).toEqual({
      phase: 'refused',
      refusal: { kind: 'mismatch', mismatch: 'recipient' },
    });
    expect(world.chain.sent).toHaveLength(0);
  });

  it('shows the same waiting send in a second tab', async () => {
    const world = await makeWorld();
    const { first, signed } = await plannedThenReload(world);
    const second = controllerOver(world, { signed }).controller;
    second.resume();
    await until(second, 'waiting');
    const state = second.getState();
    expect(state.phase === 'waiting' && state.waiting.plannedHere).toBe(true);
    expect(first.controller.getState().phase).toBe('ready');
  });

  it('marks nothing as planned here when the browser refuses the plan’s answer', async () => {
    const world = await makeWorld();
    const honest = apiOver(world);
    const signed = pageSignedMemory();
    let pending: OpenSendJson | null = null;
    // A hostile server: it answers the plan with an inflated amount, then keeps listing it.
    const hostile: RecordedApi = {
      ...honest,
      plan: async (request) => {
        const answer = await honest.plan(request);
        if (answer.kind !== 'ok' || answer.value.kind !== 'ok') return answer;
        const plan = answer.value.value;
        const facts = { ...plan.facts, amount: '5000000000' };
        pending = {
          proposalId: plan.proposalId,
          status: 'pending',
          expiresAt: new Date(plan.expiresAt).toISOString(),
          facts: { token: facts.token, amount: facts.amount, recipient: facts.recipient },
          prices: { usdPrices: plan.valuation.usdPrices, inrPerUsd: plan.valuation.inrPerUsd },
          signature: null,
          lastValidBlockHeight: null,
        };
        return ok({ kind: 'ok', value: { ...plan, facts } });
      },
      list: () => {
        const sends = OpenSendsResponse.parse({ sends: pending === null ? [] : [pending] });
        return Promise.resolve(ok({ kind: 'ok', value: sends }));
      },
    };
    const first = controllerOver(world, { api: hostile, signed }).controller;
    first.start(choiceOf(world), CONTEXT);
    await until(first, 'refused');
    const { controller } = controllerOver(world, { api: hostile, signed });
    controller.resume();
    await until(controller, 'waiting');
    const state = controller.getState();
    expect(state.phase === 'waiting' && state.waiting.plannedHere).toBe(false);
    controller.review(contact(world), 'en');
    await until(controller, 'waiting');
    expect(hostile.calls).not.toContain('reissue');
  });

  it('offers a send it planned for cancelling only when the server lists other facts under its ID', async () => {
    const world = await makeWorld();
    const { signed } = await plannedThenReload(world);
    const honest = apiOver(world);
    const changes = [
      { amount: '50000001' },
      { token: 'USDC' as const },
      { recipient: world.wallet.address },
    ];
    for (const change of changes) {
      const api: RecordedApi = {
        ...honest,
        list: async () => {
          const answer = await honest.list();
          if (answer.kind !== 'ok' || answer.value.kind !== 'ok') return answer;
          const sends = answer.value.value.sends.map((send) => ({
            ...send,
            facts: { ...send.facts, ...change },
          }));
          return ok({ kind: 'ok', value: { sends } });
        },
      };
      const { controller } = controllerOver(world, { api, signed });
      controller.resume();
      await until(controller, 'waiting');
      const state = controller.getState();
      expect(state.phase === 'waiting' && state.waiting.plannedHere).toBe(false);
      controller.review(contact(world), 'en');
      await until(controller, 'waiting');
      expect(api.calls).not.toContain('reissue');
    }
  });

  it('offers a send this browser never planned for cancelling only: Review does nothing', async () => {
    const world = await makeWorld();
    await plannedThenReload(world);
    const api = apiOver(world);
    const { controller } = controllerOver(world, { api });
    controller.resume();
    await until(controller, 'waiting');
    const state = controller.getState();
    expect(state.phase === 'waiting' && state.waiting.plannedHere).toBe(false);
    controller.review(contact(world), 'en');
    await until(controller, 'waiting');
    expect(api.calls).toEqual(['list']);
    controller.cancel();
    await until(controller, 'cancelled');
    expect([...world.store.proposals.values()][0]?.status).toBe('cancelled');
  });
});

describe('asking for open sends', () => {
  it('leaves the form as it is when there are none, or the list fails', async () => {
    const world = await makeWorld();
    const { controller } = controllerOver(world);
    controller.resume();
    await until(controller, 'idle');
    const broken: RecordedApi = { ...apiOver(world), list: () => Promise.resolve(unavailable()) };
    const other = controllerOver(world, broken).controller;
    other.resume();
    await until(other, 'idle');
  });

  it('does nothing once a send has started', async () => {
    const world = await makeWorld();
    const api = apiOver(world);
    const { controller } = controllerOver(world, { api });
    controller.start(choiceOf(world), CONTEXT);
    controller.resume();
    await until(controller, 'ready');
    expect(api.calls).not.toContain('list');
  });
});

describe('a new send refused because three already wait', () => {
  /** This page plans a send and is refused; `listed` are the ones the server says wait. */
  async function refusedOver(
    world: World,
    listed: OpenSendJson[] | 'fails',
    signed = pageSignedMemory(),
  ) {
    const api: RecordedApi = {
      ...apiOver(world),
      plan: () => Promise.resolve(ok({ kind: 'refused', error: { error: 'too_many_pending' } })),
      list: () =>
        Promise.resolve(
          listed === 'fails'
            ? unavailable()
            : ok({ kind: 'ok', value: OpenSendsResponse.parse({ sends: listed }) }),
        ),
    };
    const { controller } = controllerOver(world, { api, signed });
    controller.start(choiceOf(world), CONTEXT);
    await controller.settled();
    return controller.getState();
  }

  const REFUSED = {
    phase: 'refused',
    refusal: { kind: 'server', error: { error: 'too_many_pending' } },
  };

  const waitingSend = (world: World, n: number): OpenSendJson => ({
    proposalId: `3f0f2a9e-5a0b-4f0f-9d5e-2f6f0e6f7a1${String(n)}`,
    status: 'pending',
    expiresAt: new Date(world.now + 60_000).toISOString(),
    facts: { token: 'SOL', amount: String(n), recipient: world.contact.address },
    prices: { usdPrices: { SOL: 80, USDC: 1, USDT: 1 }, inrPerUsd: 90 },
    signature: null,
    lastValidBlockHeight: null,
  });

  it('shows one of them, to review or cancel', async () => {
    const world = await makeWorld();
    const state = await refusedOver(world, [waitingSend(world, 1), waitingSend(world, 2)]);
    expect(state.phase === 'waiting' && state.waiting.amount).toBe(1n);
  });

  it('never shows one signed here, nor one on its way', async () => {
    const world = await makeWorld();
    const signed = pageSignedMemory();
    const [first, second, third] = [1, 2, 3].map((n) => waitingSend(world, n));
    if (first === undefined || second === undefined || third === undefined)
      throw new Error('setup');
    signed.remember(first.proposalId, { signature: 'mine', lifeBound: 5n, verdict: null });
    const state = await refusedOver(
      world,
      [first, { ...second, status: 'submitted' }, third],
      signed,
    );
    expect(state.phase === 'waiting' && state.waiting.amount).toBe(3n);
  });

  it('keeps the reason on the form when they are swaps, or can’t be listed', async () => {
    const world = await makeWorld();
    expect(await refusedOver(world, [])).toEqual(REFUSED);
    expect(await refusedOver(world, 'fails')).toEqual(REFUSED);
  });
});
