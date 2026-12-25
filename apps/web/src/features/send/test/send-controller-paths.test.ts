import { describe, expect, it, vi } from 'vitest';
import { ok, unavailable } from '@/features/auth/api-outcome';
import type { SendStatusResponse } from '../contract';
import type { SignChecked } from '../send-controller';
import { createSendSlot } from '../send-slot';
import { CHANGED_HOLD_MS, FRESH_FOR_MS, LIFE_LAG_BLOCKS, POLL_INTERVAL_MS } from '../send-state';
import { BASE_FEE, ONE_SOL, tokenAccount, walletAccount } from './chain-fixtures';
import {
  advance,
  apiOver,
  choiceOf,
  CONTEXT,
  controllerOver,
  followed,
  land,
  until,
  walletSigner,
  type RecordedApi,
} from './controller-harness';
import { HEIGHT, LIFETIME, makeWorld, type World } from './server-world';

function pastTheBound(world: World): void {
  world.chain.heights.finalized = HEIGHT + LIFETIME + LIFE_LAG_BLOCKS + 1n;
}

describe('the send controller: a stale blockhash before signing', () => {
  it('fetches a fresh copy before it is too old, checks it again, and keeps the sheet', async () => {
    const world = await makeWorld();
    const { controller, time } = controllerOver(world);
    controller.start(choiceOf(world), CONTEXT);
    await until(controller, 'ready');
    const first = controller.getState();
    time.advance(FRESH_FOR_MS);
    expect(controller.getState().phase).toBe('refreshing');
    await until(controller, 'ready');
    const second = controller.getState();
    if (first.phase !== 'ready' || second.phase !== 'ready') throw new Error('not ready');
    expect([second.changed, second.held]).toEqual([false, false]);
    expect(second.send.checked.transaction.wire).not.toBe(first.send.checked.transaction.wire);
    controller.approve(walletSigner(world));
    await until(controller, 'confirming');
    expect(world.chain.sent).toHaveLength(1);
  });

  it('marks the sheet changed, holds Approve a moment, and keeps the mark on the next copy', async () => {
    const world = await makeWorld({ token: 'USDC', amount: 5_000_000n });
    const { controller, time } = controllerOver(world);
    controller.start(
      choiceOf(world, { token: 'USDC', amount: { value: '5', unit: 'token' } }),
      CONTEXT,
    );
    await until(controller, 'ready');
    const { associatedTokenAddress, mintOf } = await import('@voxsol/solana/observe');
    const theirs = await associatedTokenAddress(world.contact.address, mintOf('USDC'));
    // Meanwhile someone opened Mummy's USDC account: the fresh copy opens nothing.
    world.scenario.before.set(theirs, tokenAccount('USDC', world.contact.address, 0n));
    world.scenario.after.set(world.wallet.address, walletAccount(ONE_SOL - BASE_FEE));
    time.advance(FRESH_FOR_MS);
    await until(controller, 'ready');
    const changed = controller.getState();
    if (changed.phase !== 'ready') throw new Error(changed.phase);
    expect([changed.changed, changed.held]).toEqual([true, true]);
    const sign = vi.fn(walletSigner(world));
    controller.approve(sign);
    expect(sign).not.toHaveBeenCalled();
    time.advance(CHANGED_HOLD_MS);
    const released = controller.getState();
    expect(released.phase === 'ready' && [released.changed, released.held]).toEqual([true, false]);
    time.advance(FRESH_FOR_MS);
    await until(controller, 'ready');
    const carried = controller.getState();
    expect(carried.phase === 'ready' && [carried.changed, carried.held]).toEqual([true, false]);
  });
});

describe('the send controller: after a signature, its own RPC decides', () => {
  it('a server that sends the transaction and says its blockhash expired gets one transfer only', async () => {
    const world = await makeWorld();
    const api = apiOver(world);
    const lying: RecordedApi = {
      ...api,
      submit: async (id, transaction) => {
        await api.submit(id, transaction);
        return ok({ kind: 'refused', error: { error: 'blockhash_expired' } });
      },
    };
    const { controller, time } = controllerOver(world, lying);
    controller.start(choiceOf(world), CONTEXT);
    await until(controller, 'ready');
    controller.approve(walletSigner(world));
    await until(controller, 'confirming');
    expect(world.chain.sent).toHaveLength(1);
    await advance(time, controller, POLL_INTERVAL_MS);
    expect(controller.getState().phase).toBe('confirming');
    land(world, controller);
    time.advance(POLL_INTERVAL_MS);
    await until(controller, 'sent');
    expect(api.calls).not.toContain('reissue');
    expect(world.chain.sent).toHaveLength(1);
  });

  it('after a true blockhash_expired, asks for a new tap only once the chain shows it can’t land', async () => {
    const world = await makeWorld();
    const { controller, time } = controllerOver(world);
    controller.start(choiceOf(world), CONTEXT);
    await until(controller, 'ready');
    world.chain.heights.confirmed = HEIGHT + LIFETIME;
    controller.approve(walletSigner(world));
    await until(controller, 'confirming');
    expect(world.chain.sent).toHaveLength(0);
    world.chain.heights.confirmed = HEIGHT;
    await advance(time, controller, POLL_INTERVAL_MS);
    expect(controller.getState().phase).toBe('confirming');
    pastTheBound(world);
    time.advance(POLL_INTERVAL_MS);
    await until(controller, 'ready');
    world.chain.heights.finalized = HEIGHT - 32n;
    controller.approve(walletSigner(world));
    await until(controller, 'confirming');
    expect(world.chain.sent).toHaveLength(1);
  });

  it('a server that says "failed" while the transaction lands still ends in sent', async () => {
    const world = await makeWorld();
    const api = apiOver(world);
    const lying: RecordedApi = {
      ...api,
      submit: async (id, transaction) => {
        await api.submit(id, transaction);
        return ok({
          kind: 'ok',
          value: { status: 'failed', signature: null, failure: 'rejected' },
        });
      },
    };
    const { controller, time } = controllerOver(world, lying);
    controller.start(choiceOf(world), CONTEXT);
    await until(controller, 'ready');
    controller.approve(walletSigner(world));
    await until(controller, 'confirming');
    land(world, controller);
    time.advance(POLL_INTERVAL_MS);
    await until(controller, 'sent');
  });

  it('a server that says "finalized" alone is shown as confirming, never as sent', async () => {
    const world = await makeWorld();
    const api = apiOver(world);
    const lying: RecordedApi = {
      ...api,
      status: (id) =>
        api
          .status(id)
          .then(() =>
            ok({ kind: 'ok', value: { status: 'finalized', signature: null, failure: null } }),
          ),
    };
    const { controller, time } = controllerOver(world, lying);
    controller.start(choiceOf(world), CONTEXT);
    await until(controller, 'ready');
    controller.approve(walletSigner(world));
    await until(controller, 'confirming');
    await advance(time, controller, POLL_INTERVAL_MS);
    const state = controller.getState();
    expect(state.phase === 'confirming' && state.view).toBe('server_final');
  });

  it.each([
    ['cannot be reached', () => Promise.resolve(unavailable())],
    [
      'no longer knows the send',
      () => Promise.resolve(ok({ kind: 'refused', error: { error: 'proposal_not_found' } })),
    ],
  ] satisfies [string, RecordedApi['status']][])(
    'a server that %s while the send is followed: still ends in sent',
    async (_name, status) => {
      const world = await makeWorld();
      const { controller, time } = controllerOver(world, { ...apiOver(world), status });
      controller.start(choiceOf(world), CONTEXT);
      await until(controller, 'ready');
      controller.approve(walletSigner(world));
      await until(controller, 'confirming');
      await advance(time, controller, POLL_INTERVAL_MS);
      expect(controller.getState().phase).toBe('confirming');
      land(world, controller);
      time.advance(POLL_INTERVAL_MS);
      await until(controller, 'sent');
    },
  );

  it('when the signed transaction never reaches the server: posts it twice more, fences with cancel, then says nothing was sent', async () => {
    const world = await makeWorld();
    const api = apiOver(world);
    const offline: RecordedApi = {
      ...api,
      submit: () => {
        api.calls.push('submit lost');
        return Promise.resolve(unavailable());
      },
    };
    const { controller, time } = controllerOver(world, offline);
    controller.start(choiceOf(world), CONTEXT);
    await until(controller, 'ready');
    controller.approve(walletSigner(world));
    await until(controller, 'confirming');
    for (let poll = 0; poll < 3; poll += 1) await advance(time, controller, POLL_INTERVAL_MS);
    expect(api.calls.filter((call) => call === 'submit lost')).toHaveLength(3);
    expect(api.calls).toContain('cancel');
    const fenced = controller.getState();
    expect(fenced.phase === 'confirming' && fenced.follow.fenced).toBe(true);
    pastTheBound(world);
    time.advance(POLL_INTERVAL_MS);
    await until(controller, 'failed');
    const state = controller.getState();
    expect(state.phase === 'failed' && state.failure).toBe('expired_unlanded');
  });

  it('reads the signature from the signed bytes itself, not from the server', async () => {
    const world = await makeWorld();
    const api = apiOver(world);
    const lying: RecordedApi = {
      ...api,
      submit: async (id, transaction) => {
        await api.submit(id, transaction);
        const value: SendStatusResponse = {
          status: 'submitted',
          signature: '1'.repeat(64) as SendStatusResponse['signature'],
          failure: null,
        };
        return ok({ kind: 'ok', value });
      },
    };
    const { controller } = controllerOver(world, lying);
    controller.start(choiceOf(world), CONTEXT);
    await until(controller, 'ready');
    controller.approve(walletSigner(world));
    await until(controller, 'confirming');
    expect(followed(controller)).toBe(
      world.store.proposals.values().next().value?.transactionSignature,
    );
  });
});

describe('the send controller: signing and cancelling', () => {
  it('keeps the sheet with the reason when the passkey prompt is closed, and signs on the next tap', async () => {
    const world = await makeWorld();
    const { controller } = controllerOver(world);
    controller.start(choiceOf(world), CONTEXT);
    await until(controller, 'ready');
    const closed: SignChecked = () => Promise.resolve({ ok: false, failure: 'cancelled' });
    controller.approve(closed);
    await until(controller, 'ready');
    const state = controller.getState();
    expect(state.phase === 'ready' && state.problem).toBe('cancelled');
    controller.approve(walletSigner(world));
    await until(controller, 'confirming');
  });

  it('refuses for good when the wallet returns something other than what was checked', async () => {
    const world = await makeWorld();
    const { controller } = controllerOver(world);
    controller.start(choiceOf(world), CONTEXT);
    await until(controller, 'ready');
    controller.approve(() => Promise.resolve({ ok: false, failure: 'changed_after_signing' }));
    await until(controller, 'refused');
    expect(controller.getState()).toEqual({
      phase: 'refused',
      refusal: { kind: 'signing', failure: 'changed_after_signing' },
    });
    expect(world.chain.sent).toHaveLength(0);
  });

  it('can’t be cancelled while the passkey prompt is open: what it returns is sent', async () => {
    const world = await makeWorld();
    const { controller } = controllerOver(world);
    controller.start(choiceOf(world), CONTEXT);
    await until(controller, 'ready');
    controller.approve(walletSigner(world));
    controller.cancel();
    expect(controller.getState().phase).toBe('signing');
    await until(controller, 'confirming');
  });

  it('cancels before signing, on the server too', async () => {
    const world = await makeWorld();
    const { controller } = controllerOver(world);
    controller.start(choiceOf(world), CONTEXT);
    await until(controller, 'ready');
    controller.cancel();
    expect(controller.getState().phase).toBe('cancelled');
    await controller.settled();
    expect([...world.store.proposals.values()][0]?.status).toBe('cancelled');
  });

  it('calls off a proposal whose plan answer arrives after the user cancelled', async () => {
    const world = await makeWorld();
    const api = apiOver(world);
    const { controller } = controllerOver(world, api);
    controller.start(choiceOf(world), CONTEXT);
    controller.cancel();
    await controller.settled();
    expect(api.calls).toEqual(['plan', 'cancel']);
    expect(controller.getState().phase).toBe('cancelled');
  });
});

describe('the send controller: everything else', () => {
  it('keeps one controller per wallet in its slot across sections, until the slot is emptied', async () => {
    const world = await makeWorld();
    const slot = createSendSlot<ReturnType<typeof controllerOver>['controller']>(
      world.wallet.address,
    );
    const make = vi.fn(() => controllerOver(world).controller);
    const controller = slot.obtain(make);
    expect(slot.obtain(make)).toBe(controller);
    expect(make).toHaveBeenCalledTimes(1);
    controller.start(choiceOf(world), CONTEXT);
    await until(controller, 'ready');
    slot.empty();
    await controller.settled();
    expect([...world.store.proposals.values()][0]?.status).toBe('cancelled');
    expect(slot.obtain(make)).not.toBe(controller);
  });

  it('shows a server refusal in its own words: over the cap, with the value', async () => {
    const world = await makeWorld({ amount: 1_500_000_000n, walletSol: 3_000_000_000n });
    const { controller } = controllerOver(world);
    controller.start(choiceOf(world, { amount: { value: '1.5', unit: 'token' } }), CONTEXT);
    await until(controller, 'refused');
    expect(controller.getState()).toEqual({
      phase: 'refused',
      refusal: { kind: 'server', error: { error: 'over_cap', valueInr: '10800.00' } },
    });
  });

  it('says sending is not available while the routes answer 404 or 503', async () => {
    const world = await makeWorld();
    const absent: RecordedApi = {
      ...apiOver(world),
      plan: () => Promise.resolve(ok({ kind: 'not_available' })),
    };
    const { controller } = controllerOver(world, absent);
    controller.start(choiceOf(world), CONTEXT);
    await until(controller, 'not_available');
  });
});
