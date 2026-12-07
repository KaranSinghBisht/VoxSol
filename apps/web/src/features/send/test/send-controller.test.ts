import { buildSolTransfer } from '@voxsol/solana/send';
import { describe, expect, it, vi } from 'vitest';
import { ok } from '@/features/auth/api-outcome';
import { LIFE_LAG_BLOCKS, MAX_POLLS, POLL_INTERVAL_MS } from '../send-state';
import { bytesAddress, throwawayWallet } from './chain-fixtures';
import {
  apiOver,
  boundNow,
  choiceOf,
  CONTEXT,
  controllerOver,
  land,
  until,
  walletSigner,
  type RecordedApi,
} from './controller-harness';
import { HEIGHT, LIFETIME, makeWorld, type World } from './server-world';

/** Moves the finalized chain past every bound a transaction checked at HEIGHT gets. */
function pastTheBound(world: World): void {
  world.chain.heights.finalized = HEIGHT + LIFETIME + LIFE_LAG_BLOCKS + 1n;
}

/** Lets a few promise turns run. */
async function turns(count = 3): Promise<void> {
  for (let turn = 0; turn < count; turn += 1) await new Promise((resolve) => setImmediate(resolve));
}

describe('the send controller: a send that goes through', () => {
  it('plans, checks, previews, signs, submits, and says final only when its own RPC does', async () => {
    const world = await makeWorld();
    const { controller, time, onFinalized } = controllerOver(world);
    controller.start(choiceOf(world), CONTEXT);
    expect(controller.getState().phase).toBe('planning');
    await until(controller, 'ready');
    const ready = controller.getState();
    if (ready.phase !== 'ready') throw new Error(ready.phase);
    expect(ready.send.preview.text).toMatch(/^You send 0\.05 SOL \(about ₹360\) to Mummy \(/u);
    expect(ready.send.lifeBound).toBe(boundNow(world));
    controller.approve(walletSigner(world));
    expect(controller.getState().phase).toBe('signing');
    await until(controller, 'confirming');
    expect(world.chain.sent).toHaveLength(1);
    time.advance(POLL_INTERVAL_MS);
    await turns();
    expect(controller.getState().phase).toBe('confirming');
    land(world, controller);
    time.advance(POLL_INTERVAL_MS);
    await until(controller, 'sent');
    expect(onFinalized).toHaveBeenCalledTimes(1);
  });

  it('shows the exact token amount for rupees typed in USDC, at the server’s banded rate', async () => {
    const world = await makeWorld({
      token: 'USDC',
      amount: 5_555_555n,
      recipientHasTokenAccount: true,
    });
    const { controller } = controllerOver(world);
    controller.start(
      choiceOf(world, { token: 'USDC', amount: { value: '500', unit: 'inr' } }),
      CONTEXT,
    );
    await until(controller, 'ready');
    const state = controller.getState();
    expect(state.phase === 'ready' && state.send.approval.amount).toBe(5_555_555n);
  });

  it('reports a send that landed with an error, by its own RPC', async () => {
    const world = await makeWorld();
    const { controller, time } = controllerOver(world);
    controller.start(choiceOf(world), CONTEXT);
    await until(controller, 'ready');
    controller.approve(walletSigner(world));
    await until(controller, 'confirming');
    land(world, controller, true);
    time.advance(POLL_INTERVAL_MS);
    await until(controller, 'failed');
    const state = controller.getState();
    expect(state.phase === 'failed' && state.failure).toBe('transaction_failed');
  });

  it('says nothing left the wallet only once its own RPC is past the bound and never saw it', async () => {
    const world = await makeWorld();
    const { controller, time } = controllerOver(world);
    controller.start(choiceOf(world), CONTEXT);
    await until(controller, 'ready');
    controller.approve(walletSigner(world));
    await until(controller, 'confirming');
    world.chain.heights.finalized = boundNow(world);
    time.advance(POLL_INTERVAL_MS);
    await turns();
    expect(controller.getState().phase).toBe('confirming');
    pastTheBound(world);
    time.advance(POLL_INTERVAL_MS);
    await until(controller, 'failed');
    const state = controller.getState();
    expect(state.phase === 'failed' && state.failure).toBe('expired_unlanded');
  });

  it('stops reading after a while, says "still confirming", and reads again on "Check again"', async () => {
    const world = await makeWorld();
    const { controller, time } = controllerOver(world);
    controller.start(choiceOf(world), CONTEXT);
    await until(controller, 'ready');
    controller.approve(walletSigner(world));
    await until(controller, 'confirming');
    for (let poll = 0; poll < MAX_POLLS; poll += 1) {
      time.advance(POLL_INTERVAL_MS);
      await turns(4);
    }
    await vi.waitFor(() => {
      const state = controller.getState();
      expect(state.phase === 'confirming' && state.slow).toBe(true);
    });
    expect(time.pending()).toBe(0);
    land(world, controller);
    controller.checkAgain();
    await until(controller, 'sent');
  });
});

/** The real routes, with one of them replaced. */
function withRoute(world: World, overrides: Partial<RecordedApi>): RecordedApi {
  return { ...apiOver(world), ...overrides };
}

describe('the send controller: a server that lies before signing', () => {
  it('refuses another recipient, signs nothing, and calls the proposal off', async () => {
    const world = await makeWorld();
    const api = apiOver(world);
    const lying = withRoute(world, {
      plan: async (request) => {
        const answer = await api.plan(request);
        if (answer.kind !== 'ok' || answer.value.kind !== 'ok') return answer;
        const facts = { ...answer.value.value.facts, recipient: bytesAddress(66) };
        return ok({ kind: 'ok', value: { ...answer.value.value, facts } });
      },
    });
    const sign = vi.fn(walletSigner(world));
    const { controller } = controllerOver(world, lying);
    controller.start(choiceOf(world), CONTEXT);
    await until(controller, 'refused');
    expect(controller.getState()).toEqual({
      phase: 'refused',
      refusal: { kind: 'mismatch', mismatch: 'recipient' },
    });
    // Approve does nothing once refused: there is no checked transaction to sign.
    controller.approve(sign);
    expect(sign).not.toHaveBeenCalled();
    await vi.waitFor(() => {
      expect([...world.store.proposals.values()][0]?.status).toBe('cancelled');
    });
  });

  it('refuses another amount than the one typed', async () => {
    const world = await makeWorld();
    const api = apiOver(world);
    const padded = withRoute(world, {
      plan: async (request) => {
        const answer = await api.plan(request);
        if (answer.kind !== 'ok' || answer.value.kind !== 'ok') return answer;
        const facts = { ...answer.value.value.facts, amount: '60000000' };
        return ok({ kind: 'ok', value: { ...answer.value.value, facts } });
      },
    });
    const { controller } = controllerOver(world, padded);
    controller.start(choiceOf(world), CONTEXT);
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
    const swapped = withRoute(world, {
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
    });
    const { controller } = controllerOver(world, swapped);
    controller.start(choiceOf(world), CONTEXT);
    await until(controller, 'refused');
    expect(controller.getState()).toEqual({
      phase: 'refused',
      refusal: { kind: 'check', reason: 'wrong_recipient' },
    });
    await vi.waitFor(() => {
      expect(swapped.calls).toContain('cancel');
    });
  });

  it('refuses a transaction the server says lives longer than any can', async () => {
    const world = await makeWorld();
    const api = apiOver(world);
    const longLived = withRoute(world, {
      plan: async (request) => {
        const answer = await api.plan(request);
        if (answer.kind !== 'ok' || answer.value.kind !== 'ok') return answer;
        const lastValidBlockHeight = String(boundNow(world) + 1n);
        return ok({ kind: 'ok', value: { ...answer.value.value, lastValidBlockHeight } });
      },
    });
    const { controller } = controllerOver(world, longLived);
    controller.start(choiceOf(world), CONTEXT);
    await until(controller, 'refused');
    expect(controller.getState()).toEqual({
      phase: 'refused',
      refusal: { kind: 'mismatch', mismatch: 'lifetime' },
    });
  });

  it('refuses rupees at a rate outside the compiled band, and SOL in rupees at all', async () => {
    const world = await makeWorld({
      token: 'USDC',
      amount: 5_555_555n,
      recipientHasTokenAccount: true,
    });
    const api = apiOver(world);
    const lowRate = withRoute(world, {
      plan: async (request) => {
        const answer = await api.plan(request);
        if (answer.kind !== 'ok' || answer.value.kind !== 'ok') return answer;
        const valuation = { ...answer.value.value.valuation, inrPerUsd: 50 };
        return ok({ kind: 'ok', value: { ...answer.value.value, valuation } });
      },
    });
    const { controller } = controllerOver(world, lowRate);
    controller.start(
      choiceOf(world, { token: 'USDC', amount: { value: '500', unit: 'inr' } }),
      CONTEXT,
    );
    await until(controller, 'refused');
    expect(controller.getState()).toEqual({
      phase: 'refused',
      refusal: { kind: 'valuation', reason: 'rate_out_of_band' },
    });
    const other = await makeWorld();
    const sol = controllerOver(other).controller;
    sol.start(choiceOf(other, { amount: { value: '500', unit: 'inr' } }), CONTEXT);
    await until(sol, 'refused');
    expect(sol.getState()).toEqual({
      phase: 'refused',
      refusal: { kind: 'server', error: { error: 'token_amount_required' } },
    });
  });
});
