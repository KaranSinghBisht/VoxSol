import { describe, expect, it, vi } from 'vitest';
import { ok, unavailable } from '@/features/auth/api-outcome';
import type { SignChecked } from '../send-controller';
import { FRESH_FOR_MS } from '../send-state';
import { BASE_FEE, ONE_SOL, tokenAccount, walletAccount } from './chain-fixtures';
import {
  apiOver,
  choiceOf,
  controllerOver,
  until,
  walletSigner,
  type RecordedApi,
} from './controller-harness';
import { HEIGHT, LIFETIME, makeWorld } from './server-world';

describe('the send controller: a stale blockhash', () => {
  it('fetches a fresh transaction before it is too old, checks it again, and keeps the sheet', async () => {
    const world = await makeWorld();
    const { controller, time } = controllerOver(world);
    controller.start(choiceOf(world));
    await until(controller, 'ready');
    const first = controller.getState();
    time.advance(FRESH_FOR_MS);
    expect(controller.getState().phase).toBe('refreshing');
    await until(controller, 'ready');
    const second = controller.getState();
    if (first.phase !== 'ready' || second.phase !== 'ready') throw new Error('not ready');
    expect(second.changed).toBe(false);
    expect(second.send.checked.transaction.wire).not.toBe(first.send.checked.transaction.wire);
    expect(world.store.issued.get(second.send.proposalId)).toHaveLength(2);
    controller.approve(walletSigner(world));
    await until(controller, 'confirming');
    expect(world.chain.sent).toHaveLength(1);
  });

  it('marks the sheet changed when the fresh transaction would show other amounts', async () => {
    const world = await makeWorld({ token: 'USDC', amount: 5_000_000n });
    const { controller, time } = controllerOver(world);
    controller.start(choiceOf(world, { token: 'USDC', amount: { value: '5', unit: 'token' } }));
    await until(controller, 'ready');
    const first = controller.getState();
    if (first.phase !== 'ready') throw new Error(first.phase);
    expect(first.send.preview.text).toContain('Opening Mummy');
    // Meanwhile someone opened Mummy's USDC account: the fresh copy opens nothing.
    const { associatedTokenAddress, mintOf } = await import('@voxsol/solana/observe');
    const theirs = await associatedTokenAddress(world.contact.address, mintOf('USDC'));
    world.scenario.before.set(theirs, tokenAccount('USDC', world.contact.address, 0n));
    world.scenario.after.set(world.wallet.address, walletAccount(ONE_SOL - BASE_FEE));
    time.advance(FRESH_FOR_MS);
    await until(controller, 'refreshing');
    await until(controller, 'ready');
    const second = controller.getState();
    if (second.phase !== 'ready') throw new Error(second.phase);
    expect(second.changed).toBe(true);
    expect(second.send.preview.text).not.toContain('Opening Mummy');
    expect(second.send.preview.diff.accountDeposit).toBeUndefined();
  });

  it('after signing, a blockhash about to expire gets a fresh transaction and a new tap', async () => {
    const world = await makeWorld();
    const { controller } = controllerOver(world);
    controller.start(choiceOf(world));
    await until(controller, 'ready');
    world.chain.heights.confirmed = HEIGHT + LIFETIME;
    controller.approve(walletSigner(world));
    await until(controller, 'refreshing');
    world.chain.heights.confirmed = HEIGHT;
    await until(controller, 'ready');
    expect(world.chain.sent).toHaveLength(0);
    controller.approve(walletSigner(world));
    await until(controller, 'confirming');
    expect(world.chain.sent).toHaveLength(1);
  });
});

describe('the send controller: signing', () => {
  it('keeps the sheet with the reason when the passkey prompt is closed, and signs on the next tap', async () => {
    const world = await makeWorld();
    const { controller } = controllerOver(world);
    controller.start(choiceOf(world));
    await until(controller, 'ready');
    const closed: SignChecked = () => Promise.resolve({ ok: false, failure: 'cancelled' });
    controller.approve(closed);
    await vi.waitFor(() => {
      const state = controller.getState();
      expect(state.phase === 'ready' && state.problem).toBe('cancelled');
    });
    controller.approve(walletSigner(world));
    await until(controller, 'confirming');
  });

  it('refuses for good when the wallet returns something other than what was checked', async () => {
    const world = await makeWorld();
    const { controller } = controllerOver(world);
    controller.start(choiceOf(world));
    await until(controller, 'ready');
    controller.approve(() => Promise.resolve({ ok: false, failure: 'changed_after_signing' }));
    await until(controller, 'refused');
    expect(controller.getState()).toEqual({
      phase: 'refused',
      refusal: { kind: 'signing', failure: 'changed_after_signing' },
    });
    expect(world.chain.sent).toHaveLength(0);
  });
});

describe('the send controller: everything else', () => {
  it('cancels before signing, on the server too', async () => {
    const world = await makeWorld();
    const { controller } = controllerOver(world);
    controller.start(choiceOf(world));
    await until(controller, 'ready');
    controller.cancel();
    expect(controller.getState().phase).toBe('cancelled');
    await vi.waitFor(() => {
      expect([...world.store.proposals.values()][0]?.status).toBe('cancelled');
    });
  });

  it('calls off a proposal whose plan answer arrives after the user cancelled', async () => {
    const world = await makeWorld();
    const api = apiOver(world);
    const { controller } = controllerOver(world, api);
    controller.start(choiceOf(world));
    controller.cancel();
    await vi.waitFor(() => {
      expect(api.calls).toEqual(['plan', 'cancel']);
    });
    expect(controller.getState().phase).toBe('cancelled');
  });

  it('shows a server refusal in its own words: over the cap, with the value', async () => {
    const world = await makeWorld({ amount: 1_500_000_000n, walletSol: 3_000_000_000n });
    const { controller } = controllerOver(world);
    controller.start(choiceOf(world, { amount: { value: '1.5', unit: 'token' } }));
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
    controller.start(choiceOf(world));
    await until(controller, 'not_available');
  });

  it('asks where a send stands when the submit got no answer, and posts it again if it never arrived', async () => {
    const world = await makeWorld();
    const api = apiOver(world);
    let lost = true;
    const flaky: RecordedApi = {
      ...api,
      submit: (id, transaction) => {
        if (!lost) return api.submit(id, transaction);
        lost = false;
        api.calls.push('submit lost');
        return Promise.resolve(unavailable());
      },
    };
    const { controller, time } = controllerOver(world, flaky);
    controller.start(choiceOf(world));
    await until(controller, 'ready');
    controller.approve(walletSigner(world));
    await until(controller, 'confirming');
    time.advance(2_000);
    await vi.waitFor(() => {
      expect(world.chain.sent).toHaveLength(1);
    });
    expect(api.calls).toEqual(['plan', 'submit lost', 'status', 'submit']);
  });
});
