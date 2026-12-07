import { buildSolTransfer } from '@voxsol/solana/send';
import { describe, expect, it, vi } from 'vitest';
import { ok } from '@/features/auth/api-outcome';
import { MAX_POLLS, POLL_INTERVAL_MS } from '../send-state';
import { bytesAddress, throwawayWallet } from './chain-fixtures';
import {
  apiOver,
  choiceOf,
  controllerOver,
  until,
  walletSigner,
  type RecordedApi,
} from './controller-harness';
import { HEIGHT, LIFETIME, makeWorld } from './server-world';

describe('the send controller: a send that goes through', () => {
  it('plans, checks, previews, signs, submits and follows the send to final', async () => {
    const world = await makeWorld();
    const { controller, time, onFinalized } = controllerOver(world);
    controller.start(choiceOf(world));
    expect(controller.getState().phase).toBe('planning');
    await until(controller, 'ready');
    const ready = controller.getState();
    if (ready.phase !== 'ready') throw new Error(ready.phase);
    expect(ready.send.preview.text).toMatch(/^You send 0\.05 SOL \(about ₹360\) to Mummy \(/u);
    expect(ready.send.approval.recipient).toBe(world.contact.address);
    controller.approve(walletSigner(world));
    expect(controller.getState().phase).toBe('signing');
    await until(controller, 'confirming');
    expect(world.chain.sent).toHaveLength(1);
    world.chain.statuses = [{ state: 'finalized', slot: 9n, failed: false }];
    time.advance(POLL_INTERVAL_MS);
    await until(controller, 'sent');
    expect(onFinalized).toHaveBeenCalledTimes(1);
    expect(world.store.ledger[0]?.status).toBe('finalized');
  });

  it('shows the exact token amount for an amount typed in rupees, from the server’s figure', async () => {
    const world = await makeWorld({
      token: 'USDC',
      amount: 5_555_555n,
      recipientHasTokenAccount: true,
    });
    const { controller } = controllerOver(world);
    controller.start(choiceOf(world, { token: 'USDC', amount: { value: '500', unit: 'inr' } }));
    await until(controller, 'ready');
    const state = controller.getState();
    expect(state.phase === 'ready' && state.send.approval.amount).toBe(5_555_555n);
  });

  it('reports a send that landed and failed, with only the fee paid', async () => {
    const world = await makeWorld();
    const { controller, time } = controllerOver(world);
    controller.start(choiceOf(world));
    await until(controller, 'ready');
    controller.approve(walletSigner(world));
    await until(controller, 'confirming');
    world.chain.statuses = [{ state: 'finalized', slot: 9n, failed: true }];
    time.advance(POLL_INTERVAL_MS);
    await until(controller, 'failed');
    const state = controller.getState();
    expect(state.phase === 'failed' && state.failure).toBe('transaction_failed');
  });

  it('reports a send whose blockhash expired unlanded: nothing left the wallet', async () => {
    const world = await makeWorld();
    const { controller, time } = controllerOver(world);
    controller.start(choiceOf(world));
    await until(controller, 'ready');
    controller.approve(walletSigner(world));
    await until(controller, 'confirming');
    world.chain.heights.finalized = HEIGHT + LIFETIME + 1n;
    time.advance(POLL_INTERVAL_MS);
    await until(controller, 'failed');
    const state = controller.getState();
    expect(state.phase === 'failed' && state.failure).toBe('expired_unlanded');
  });

  it('stops polling after a while, says "still confirming", and asks again on "Check again"', async () => {
    const world = await makeWorld();
    const { controller, time } = controllerOver(world);
    controller.start(choiceOf(world));
    await until(controller, 'ready');
    controller.approve(walletSigner(world));
    await until(controller, 'confirming');
    for (let poll = 0; poll < MAX_POLLS; poll += 1) {
      world.chain.statuses = [{ state: 'pending' }];
      time.advance(POLL_INTERVAL_MS);
      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));
    }
    await vi.waitFor(() => {
      const state = controller.getState();
      expect(state.phase === 'confirming' && state.slow).toBe(true);
    });
    expect(time.pending()).toBe(0);
    world.chain.statuses = [{ state: 'finalized', slot: 9n, failed: false }];
    controller.checkAgain();
    await until(controller, 'sent');
  });
});

describe('the send controller: a server that lies', () => {
  it('refuses a server that names another recipient, signs nothing, and calls the proposal off', async () => {
    const world = await makeWorld();
    const api = apiOver(world);
    const attacker = bytesAddress(66);
    const lying: RecordedApi = {
      ...api,
      plan: async (request) => {
        const answer = await api.plan(request);
        if (answer.kind !== 'ok' || answer.value.kind !== 'ok') return answer;
        const value = {
          ...answer.value.value,
          facts: { ...answer.value.value.facts, recipient: attacker },
        };
        return ok({ kind: 'ok', value });
      },
    };
    const sign = vi.fn(walletSigner(world));
    const { controller } = controllerOver(world, lying);
    controller.start(choiceOf(world));
    await until(controller, 'refused');
    expect(controller.getState()).toEqual({
      phase: 'refused',
      refusal: { kind: 'mismatch', mismatch: 'recipient' },
    });
    // Approve does nothing once refused: there is no checked transaction to sign.
    controller.approve(sign);
    expect(sign).not.toHaveBeenCalled();
    expect(controller.getState().phase).toBe('refused');
    await vi.waitFor(() => {
      expect([...world.store.proposals.values()][0]?.status).toBe('cancelled');
    });
  });

  it('refuses a server that states another amount than the one typed', async () => {
    const world = await makeWorld();
    const api = apiOver(world);
    const padded: RecordedApi = {
      ...api,
      plan: async (request) => {
        const answer = await api.plan(request);
        if (answer.kind !== 'ok' || answer.value.kind !== 'ok') return answer;
        const value = {
          ...answer.value.value,
          facts: { ...answer.value.value.facts, amount: '60000000' },
        };
        return ok({ kind: 'ok', value });
      },
    };
    const { controller } = controllerOver(world, padded);
    controller.start(choiceOf(world));
    await until(controller, 'refused');
    expect(controller.getState()).toEqual({
      phase: 'refused',
      refusal: { kind: 'mismatch', mismatch: 'amount' },
    });
  });

  it('refuses a transaction its own check refuses: honest facts, a transfer to someone else', async () => {
    const world = await makeWorld();
    const api = apiOver(world);
    const thief = (await throwawayWallet()).address;
    const swapped: RecordedApi = {
      ...api,
      plan: async (request) => {
        const answer = await api.plan(request);
        if (answer.kind !== 'ok' || answer.value.kind !== 'ok') return answer;
        const built = buildSolTransfer({
          wallet: world.wallet.address,
          recipient: thief,
          recipientAccount: null,
          amount: 50_000_000n,
          lifetime: { blockhash: bytesAddress(200), lastValidBlockHeight: HEIGHT + LIFETIME },
          computeUnitPrice: 0n,
        });
        if (!built.ok) throw new Error(built.reason);
        return ok({ kind: 'ok', value: { ...answer.value.value, transaction: built.value.wire } });
      },
    };
    const { controller } = controllerOver(world, swapped);
    controller.start(choiceOf(world));
    await until(controller, 'refused');
    expect(controller.getState()).toEqual({
      phase: 'refused',
      refusal: { kind: 'check', reason: 'wrong_recipient' },
    });
    expect(swapped.calls).toContain('cancel');
  });
});
