import { describe, expect, it, vi } from 'vitest';
import { ok, SIGNED_OUT, unavailable } from '@/features/auth/api-outcome';
import type { SigningFailure } from '@/features/signing/signing-failure';
import type { SwapApi } from '../swap-api';
import type { SwapControllerDeps } from '../swap-flow';
import { CHANGED_HOLD_MS, FRESH_FOR_MS, SIGNING_MARGIN_MS, type SwapState } from '../swap-state';
import { browserFor, checkOver, type Browser } from './browser-harness';
import { MINIMUM } from './swap-fixtures';
import {
  approve,
  at,
  CHOICE,
  freshOrder,
  onTheForm,
  onTheSheet,
  read,
  statusOf,
} from './swap-paths';
import { makeSwapWorld } from './swap-world';

const start = async (browser: Browser, requestId?: string) => {
  browser.controller.start(CHOICE, 'en', requestId);
  await browser.controller.settled();
};
const signingEnds = async (browser: Browser, failure: SigningFailure, first = () => undefined) => {
  browser.controller.approve(() => {
    first();
    return Promise.resolve({ ok: false, failure });
  });
  await browser.controller.settled();
};

const refusedCheck = Promise.resolve({ ok: false, reason: 'state_changed' } as const);
type Check = SwapControllerDeps['check'];

/** A check that waits until the test lets it go. */
function heldCheck() {
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  const check =
    (then: Check): Check =>
    (wire, approval) =>
      held.then(() => then(wire, approval));
  return {
    check,
    release: () => {
      release();
    },
  };
}

describe('a swap before its signature: the plan', () => {
  it('carries the ask it answers, and none when it answers none', async () => {
    for (const requestId of ['3f0f2a9e-5a0b-4f0f-9d5e-2f6f0e6f7a10', undefined]) {
      const { browser } = await onTheForm();
      const plan = vi.spyOn(browser.api, 'plan');
      await start(browser, requestId);
      const [request] = plan.mock.calls[0] ?? [];
      expect(request?.requestId).toBe(requestId);
      expect(Object.keys(request ?? {}).includes('requestId')).toBe(requestId !== undefined);
    }
  });

  it('says why there is none: signed out, switched off, out of reach, too fast, or refused', async () => {
    const answers: [Awaited<ReturnType<SwapApi['plan']>>, SwapState][] = [
      [SIGNED_OUT, { phase: 'refused', refusal: { kind: 'signed_out' } }],
      [ok({ kind: 'not_available' }), { phase: 'not_available' }],
      [unavailable(), { phase: 'refused', refusal: { kind: 'unreachable', rateLimited: false } }],
      [
        ok({ kind: 'refused', error: { error: 'over_cap', valueInr: '2100' } }),
        {
          phase: 'refused',
          refusal: { kind: 'server', error: { error: 'over_cap', valueInr: '2100' } },
        },
      ],
    ];
    for (const [answer, shown] of answers) {
      const { browser } = await onTheForm();
      vi.spyOn(browser.api, 'plan').mockResolvedValue(answer);
      const cancel = vi.spyOn(browser.api, 'cancel');
      await start(browser);
      expect(browser.controller.getState()).toEqual(shown);
      expect(cancel).not.toHaveBeenCalled();
    }
  });

  it('is called off when the browser’s own check refuses it', async () => {
    const { world, browser } = await onTheForm(
      {},
      { check: () => Promise.resolve({ ok: false, reason: 'wrong_recipient' }) },
    );
    await start(browser);
    expect(at(browser, 'refused').refusal).toEqual({
      kind: 'check',
      reason: 'wrong_recipient',
    });
    const [proposalId = ''] = [...world.store.proposals.keys()];
    expect(statusOf(world, proposalId)).toBe('cancelled');
  });

  it('is called off when the user cancels while it is being made, or being checked', async () => {
    const { world, browser } = await onTheForm();
    browser.controller.start(CHOICE, 'en');
    expect(browser.controller.getState().phase).toBe('planning');
    browser.controller.cancel();
    await browser.controller.settled();
    expect(browser.controller.getState().phase).toBe('cancelled');
    const [planned = ''] = [...world.store.proposals.keys()];
    expect(statusOf(world, planned)).toBe('cancelled');

    const held = heldCheck();
    const other = await onTheForm({}, { check: held.check(() => refusedCheck) });
    other.browser.controller.start(CHOICE, 'en');
    await vi.waitFor(() => at(other.browser, 'checking'));
    const { proposalId } = at(other.browser, 'checking');
    const cancel = vi.spyOn(other.browser.api, 'cancel');
    other.browser.controller.cancel();
    expect(cancel).toHaveBeenCalledWith(proposalId);
    held.release();
    await other.browser.controller.settled();
    expect(other.browser.controller.getState().phase).toBe('cancelled');
    expect(statusOf(other.world, proposalId)).toBe('cancelled');
  });

  it('is remembered as made here only once it is on the sheet', async () => {
    const facts = { from: 'USDC', to: 'USDT', amount: 10_000_000n } as const;
    const shown = await onTheSheet();
    expect(shown.browser.memory.plannedHere(shown.proposalId, facts)).toBe(true);

    const held = heldCheck();
    const world = await makeSwapWorld();
    const real = checkOver(world);
    const browser = browserFor(world, { check: held.check(real) });
    const marked = vi.spyOn(browser.memory, 'markPlanned');
    browser.controller.start(CHOICE, 'en');
    await vi.waitFor(() => at(browser, 'checking'));
    browser.controller.cancel();
    held.release();
    await browser.controller.settled();
    expect(browser.controller.getState().phase).toBe('cancelled');
    expect(marked).not.toHaveBeenCalled();
  });

  it('is asked for once: a second Start while one runs, or is on the sheet, does nothing', async () => {
    const { browser } = await onTheForm();
    const plan = vi.spyOn(browser.api, 'plan');
    browser.controller.start(CHOICE, 'en');
    browser.controller.start(CHOICE, 'en');
    await browser.controller.settled();
    browser.controller.start(CHOICE, 'en');
    await browser.controller.settled();
    expect(plan).toHaveBeenCalledTimes(1);
    at(browser, 'ready');
  });
});

describe('a swap before its signature: the sheet', () => {
  it('takes a quote with under 15 seconds left back for a fresh one: that tap signs nothing', async () => {
    const { world, browser, proposalId } = await onTheSheet();
    await freshOrder(world, 15);
    world.now += FRESH_FOR_MS;
    const sign = vi.fn(browser.sign);
    browser.controller.approve(sign);
    expect(browser.controller.getState().phase).toBe('refreshing');
    await browser.controller.settled();
    expect(sign).not.toHaveBeenCalled();
    const fresh = at(browser, 'ready');
    expect([fresh.swap.proposalId, fresh.changed]).toEqual([proposalId, false]);
    await approve(browser);
    at(browser, 'confirming');
  });

  it('is told how long each wait is: a fresh quote at 40 seconds, or 15 before a quote’s own end', async () => {
    const { browser } = await onTheSheet();
    expect(browser.timers.pending.map(({ ms }) => ms)).toEqual([FRESH_FOR_MS]);
    const { world, browser: other } = await onTheForm();
    const plan = other.api.plan.bind(other.api);
    other.api.plan = async (request) => {
      const answer = await plan(request);
      if (answer.kind !== 'ok' || answer.value.kind !== 'ok') throw new Error('no plan');
      const quoteExpiresAt = new Date(world.now + 30_000).toISOString();
      const { facts } = answer.value.value;
      return ok({
        kind: 'ok',
        value: { ...answer.value.value, facts: { ...facts, quoteExpiresAt } },
      });
    };
    await start(other);
    expect(other.timers.pending.map(({ ms }) => ms)).toEqual([30_000 - SIGNING_MARGIN_MS]);
  });

  it('lets a worse quote be approved a second after it came, still marked as changed', async () => {
    const { world, browser } = await onTheSheet();
    await freshOrder(world, 15, { minimum: MINIMUM - 5n });
    await read(browser);
    expect(at(browser, 'ready')).toMatchObject({ changed: true, held: true });
    const hold = browser.timers.pending.find(({ ms }) => ms === CHANGED_HOLD_MS);
    hold?.task();
    expect(at(browser, 'ready')).toMatchObject({ changed: true, held: false, problem: null });
    await approve(browser);
    at(browser, 'confirming');
  });

  it('is over, with nothing asked, once the proposal’s own time has run out', async () => {
    const { world, browser } = await onTheSheet();
    const requote = vi.spyOn(browser.api, 'requote');
    world.now = at(browser, 'ready').swap.expiresAt;
    await read(browser);
    expect(at(browser, 'refused').refusal).toEqual({ kind: 'server', error: { error: 'expired' } });
    expect(requote).not.toHaveBeenCalled();
  });

  it('is called off, saying why, when a fresh quote is refused', async () => {
    const { world, browser, proposalId } = await onTheSheet();
    world.jupiter.orderStatus = 400;
    await read(browser);
    expect(at(browser, 'refused').refusal.kind).toBe('server');
    expect(statusOf(world, proposalId)).toBe('cancelled');
  });
});

describe('a swap before its signature: the passkey', () => {
  it('comes back to the same sheet, saying what happened, after a passkey that can be tried again', async () => {
    for (const failure of ['cancelled', 'mfa_failed', 'timed_out', 'wallet_unavailable'] as const) {
      const { world, browser, proposalId } = await onTheSheet();
      await signingEnds(browser, failure);
      expect(at(browser, 'ready')).toMatchObject({
        swap: { proposalId },
        problem: failure,
        changed: false,
        held: false,
      });
      expect(statusOf(world, proposalId)).toBe('pending');
      await approve(browser);
      at(browser, 'confirming');
    }
  });

  it('fetches a fresh quote instead, when the sheet’s ran out under the prompt', async () => {
    const { world, browser, proposalId } = await onTheSheet();
    await freshOrder(world, 15);
    const requote = vi.spyOn(browser.api, 'requote');
    await signingEnds(browser, 'cancelled', () => {
      world.now += FRESH_FOR_MS;
    });
    expect(requote.mock.calls).toEqual([[proposalId]]);
    expect(at(browser, 'ready')).toMatchObject({ swap: { proposalId }, problem: null });
  });

  it('is over, and called off, when the signature can’t be trusted', async () => {
    for (const failure of ['changed_after_signing', 'not_supported'] as const) {
      const { world, browser, proposalId } = await onTheSheet();
      await signingEnds(browser, failure);
      expect(at(browser, 'refused').refusal).toEqual({ kind: 'signing', failure });
      expect(statusOf(world, proposalId)).toBe('cancelled');
      expect(browser.memory.recall(proposalId)).toBeNull();
    }
  });

  it('can’t be cancelled while the prompt is open: a signature may be on its way', async () => {
    const { world, browser, proposalId } = await onTheSheet();
    const cancel = vi.spyOn(browser.api, 'cancel');
    browser.controller.approve((checked, latest) => {
      browser.controller.cancel();
      browser.controller.reset();
      browser.controller.start(CHOICE, 'en');
      expect(browser.controller.getState()).toMatchObject({ phase: 'signing', renewing: false });
      return browser.sign(checked, latest);
    });
    await browser.controller.settled();
    at(browser, 'confirming');
    expect(cancel).not.toHaveBeenCalled();
    expect(statusOf(world, proposalId)).toBe('submitted');
  });
});

describe('leaving a swap', () => {
  it('calls off what is on the sheet, and leaves no timer behind', async () => {
    const { world, browser, proposalId } = await onTheSheet();
    browser.controller.dispose();
    await browser.controller.settled();
    expect(statusOf(world, proposalId)).toBe('cancelled');
    expect(browser.timers.pending.every(({ cancelled }) => cancelled)).toBe(true);
  });

  it('drops an answer still on its way', async () => {
    const { world, browser } = await onTheForm();
    browser.controller.start(CHOICE, 'en');
    browser.controller.dispose();
    const changes = vi.fn();
    browser.controller.subscribe(changes);
    await browser.controller.settled();
    expect(changes).not.toHaveBeenCalled();
    const [proposalId = ''] = [...world.store.proposals.keys()];
    expect(statusOf(world, proposalId)).toBe('cancelled');
  });

  it('goes back to the form from an ended swap or a refusal, never from one under way', async () => {
    const { browser, proposalId } = await onTheSheet();
    browser.controller.reset();
    expect(at(browser, 'ready').swap.proposalId).toBe(proposalId);
    browser.controller.cancel();
    browser.controller.reset();
    expect(browser.controller.getState()).toEqual({ phase: 'idle' });
    browser.controller.cancel();
    expect(browser.controller.getState()).toEqual({ phase: 'idle' });
  });
});
