import { getBase64Encoder, getTransactionDecoder, type Instruction } from '@solana/kit';
import { checkTransaction } from '@voxsol/solana/verify';
import { describe, expect, it } from 'vitest';
import { ok } from '@/features/auth/api-outcome';
import {
  BASE_FEE,
  bytesAddress,
  ONE_SOL,
  walletAccount,
} from '@/features/send/test/chain-fixtures';
import type { SwapChoice } from '../approval';
import { POST_WITHIN_MS, SIGN_WITHIN_MS } from '../swap-state';
import { browserFor, type Browser } from './browser-harness';
import { MINIMUM, priorityFee, PROMISED, swapWire } from './swap-fixtures';
import { makeSwapWorld, type SwapWorld } from './swap-world';

/**
 * Which quote the passkey signs: the one on the sheet while it is young,
 * then a fresh one that is no worse than what the sheet promised.
 */

const CHOICE: SwapChoice = { from: 'USDC', to: 'USDT', amount: { value: '10', unit: 'token' } };

function messageOf(wire: string | undefined): string {
  const bytes = getBase64Encoder().encode(wire ?? '');
  return Buffer.from(getTransactionDecoder().decode(bytes).messageBytes).toString('hex');
}

async function onTheSheet() {
  const world = await makeSwapWorld();
  const browser = browserFor(world);
  browser.controller.start(CHOICE, 'en');
  await browser.controller.settled();
  return { world, browser };
}

/** Jupiter's next order: its own blockhash, this minimum, and anything ahead of its route. */
async function nextOrder(
  world: SwapWorld,
  minimum = MINIMUM,
  extra: readonly Instruction[] = [],
): Promise<string> {
  const [first] = world.jupiter.orders;
  if (first === undefined) throw new Error('setup');
  const blockhash = bytesAddress(21) as never;
  const wire = await swapWire({ ...world.shape, blockhash, extra });
  world.jupiter.orders = [{ ...first, wire, minimum }];
  return wire;
}

/** Approves with a passkey that takes `ms`. */
async function approve(world: SwapWorld, browser: Browser, ms: number): Promise<void> {
  browser.controller.approve((checked, latest) => {
    world.now += ms;
    return browser.sign(checked, latest);
  });
  await browser.controller.settled();
}

describe('which quote the passkey signs', () => {
  it('the one on the sheet, while it is young', async () => {
    const { world, browser } = await onTheSheet();
    const [shown] = world.jupiter.orders;
    await nextOrder(world);
    await approve(world, browser, SIGN_WITHIN_MS - 1);
    const [executed] = world.jupiter.executed;
    expect(messageOf(executed?.signedTransaction)).toBe(messageOf(shown?.wire));
  });

  it('a fresh one, with no second tap, when the sheet’s is old, and its life is the one followed', async () => {
    const { world, browser } = await onTheSheet();
    const fresh = await nextOrder(world);
    world.chain.base.heights.confirmed += 60n;
    await approve(world, browser, SIGN_WITHIN_MS);
    expect([browser.signs, world.jupiter.executed.length]).toEqual([1, 1]);
    expect(messageOf(world.jupiter.executed[0]?.signedTransaction)).toBe(messageOf(fresh));
    const state = browser.controller.getState();
    if (state.phase !== 'confirming') throw new Error(state.phase);
    expect(state.target.lifeBound).toBe(world.chain.base.heights.confirmed + 225n);
  });

  it('a fresh one that is a little worse but still keeps the sheet’s promise, held to it', async () => {
    const { world, browser } = await onTheSheet();
    await nextOrder(world, PROMISED);
    await approve(world, browser, SIGN_WITHIN_MS);
    expect([browser.signs, world.jupiter.executed.length]).toEqual([1, 1]);
    const state = browser.controller.getState();
    if (state.phase !== 'confirming') throw new Error(state.phase);
    expect(state.target.swap?.approval.output.minAmount).toBe(PROMISED);
  });

  it('none that breaks the promise: the sheet shows it, for a new tap', async () => {
    const { world, browser } = await onTheSheet();
    await nextOrder(world, PROMISED - 1n);
    await approve(world, browser, SIGN_WITHIN_MS);
    expect([browser.signs, world.jupiter.executed.length]).toEqual([0, 0]);
    expect(browser.controller.getState()).toMatchObject({
      phase: 'ready',
      changed: true,
      held: true,
    });
  });

  it('none that costs more than the sheet said: the sheet shows it, for a new tap', async () => {
    const { world, browser } = await onTheSheet();
    // Jupiter picks its priority fee anew for every order: this one is dearer.
    const tip = 994_000n;
    await nextOrder(world, MINIMUM, priorityFee(tip));
    world.scenario.after.set(world.wallet.address, walletAccount(ONE_SOL - BASE_FEE - tip));
    await approve(world, browser, SIGN_WITHIN_MS);
    expect([browser.signs, world.jupiter.executed.length]).toEqual([0, 0]);
    expect(browser.controller.getState()).toMatchObject({
      phase: 'ready',
      changed: true,
      held: true,
    });
  });

  it('none once the user cancels while the fresh one is fetched', async () => {
    const { world, browser } = await onTheSheet();
    await nextOrder(world);
    browser.controller.approve((checked, latest) => {
      world.now += SIGN_WITHIN_MS;
      return browser.sign(checked, () => {
        const fetching = latest();
        expect(browser.controller.getState()).toMatchObject({ phase: 'signing', renewing: true });
        browser.controller.cancel();
        return fetching;
      });
    });
    await browser.controller.settled();
    expect(browser.controller.getState().phase).toBe('cancelled');
    expect([browser.signs, world.jupiter.executed.length]).toEqual([0, 0]);
  });

  it('none when the server has no fresh one to give', async () => {
    const { world, browser } = await onTheSheet();
    let calls = 0;
    browser.api.requote = () => {
      calls += 1;
      return Promise.resolve(ok({ kind: 'refused', error: { error: 'no_route' } }));
    };
    await approve(world, browser, SIGN_WITHIN_MS);
    expect(calls).toBe(1);
    expect(browser.controller.getState()).toMatchObject({
      phase: 'refused',
      refusal: { kind: 'server', error: { error: 'no_route' } },
    });
    expect([browser.signs, world.jupiter.executed.length]).toEqual([0, 0]);
  });

  /** The proposal on the sheet, so a later cancel can be told from a kept one. */
  function proposalOn(browser: Browser): string {
    const state = browser.controller.getState();
    if (state.phase !== 'ready') throw new Error(state.phase);
    return state.swap.proposalId;
  }

  it('tries the fresh quote once more after a rate limit, and does not cancel', async () => {
    const { world, browser } = await onTheSheet();
    const proposalId = proposalOn(browser);
    await nextOrder(world);
    let calls = 0;
    const real = browser.api.requote.bind(browser.api);
    browser.api.requote = (id) => {
      calls += 1;
      if (calls === 1) {
        return Promise.resolve(ok({ kind: 'refused', error: { error: 'rate_limited' } }));
      }
      return real(id);
    };
    await approve(world, browser, SIGN_WITHIN_MS);
    expect(calls).toBe(2);
    expect(browser.controller.getState().phase).toBe('confirming');
    expect(world.store.proposals.get(proposalId)?.status).not.toBe('cancelled');
    expect([browser.signs, world.jupiter.executed.length]).toEqual([1, 1]);
  });

  it('cancels after a second rate limit, and does not try a third time', async () => {
    const { world, browser } = await onTheSheet();
    const proposalId = proposalOn(browser);
    let calls = 0;
    browser.api.requote = () => {
      calls += 1;
      return Promise.resolve(ok({ kind: 'refused', error: { error: 'rate_limited' } }));
    };
    await approve(world, browser, SIGN_WITHIN_MS);
    expect(calls).toBe(2);
    expect(browser.controller.getState()).toMatchObject({
      phase: 'refused',
      refusal: { kind: 'server', error: { error: 'rate_limited' } },
    });
    expect(world.store.proposals.get(proposalId)?.status).toBe('cancelled');
    expect([browser.signs, world.jupiter.executed.length]).toEqual([0, 0]);
  });

  it('tries once more when the fresh check sees state_changed, and then signs', async () => {
    const world = await makeSwapWorld();
    let checks = 0;
    const browser = browserFor(world, {
      check: (wire, approval) => {
        checks += 1;
        if (checks === 2) return Promise.resolve({ ok: false, reason: 'state_changed' });
        return checkTransaction(wire, approval, {
          rpc: world.chain.observation,
          loadLookupTables: () => Promise.resolve({}),
        });
      },
    });
    browser.controller.start(CHOICE, 'en');
    await browser.controller.settled();
    const proposalId = proposalOn(browser);
    await nextOrder(world);
    const first = world.jupiter.orders[0];
    if (first === undefined) throw new Error('setup');
    const wire = await swapWire({ ...world.shape, blockhash: bytesAddress(22) as never });
    world.jupiter.orders = [first, { ...first, wire }];
    await approve(world, browser, SIGN_WITHIN_MS);
    expect(checks).toBe(3);
    expect(browser.controller.getState().phase).toBe('confirming');
    expect(world.store.proposals.get(proposalId)?.status).not.toBe('cancelled');
    expect([browser.signs, world.jupiter.executed.length]).toEqual([1, 1]);
  });
});

describe('a signature that comes back late', () => {
  /** Approves the quote on the sheet, whose signature takes `ms` to come back. */
  async function backAfter(ms: number) {
    const { world, browser } = await onTheSheet();
    browser.controller.approve(async (checked, latest) => {
      const signed = await browser.sign(checked, latest);
      world.now += ms;
      await nextOrder(world);
      return signed;
    });
    await browser.controller.settled();
    return { world, browser };
  }

  it('is posted while its quote still has life in it', async () => {
    const { world } = await backAfter(POST_WITHIN_MS - 1);
    expect(world.jupiter.executed).toHaveLength(1);
  });

  it('is dropped, unposted, once that quote is all but dead', async () => {
    const { world, browser } = await backAfter(POST_WITHIN_MS);
    expect([browser.signs, browser.api.submits, world.jupiter.executed.length]).toEqual([1, 0, 0]);
    const state = browser.controller.getState();
    if (state.phase !== 'ready') throw new Error(state.phase);
    expect(browser.memory.recall(state.swap.proposalId)).toBeNull();
  });
});
