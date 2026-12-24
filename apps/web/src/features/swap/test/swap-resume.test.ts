import { describe, expect, it, vi } from 'vitest';
import { ok, unavailable } from '@/features/auth/api-outcome';
import type { OpenSwap } from '../contract';
import { browserFor, type Browser } from './browser-harness';
import {
  approve,
  at,
  freshOrder,
  land,
  onTheForm,
  onTheSheet,
  pastTheBound,
  read,
  statusOf,
} from './swap-paths';
import { strangerId, type SwapWorld, type SwapWorldOptions } from './swap-world';

const PLANNED = { from: 'USDC', to: 'USDT', amount: 10_000_000n } as const;

/** The same user in a new page: with this browser's memory, or in another browser with none. */
async function reload(world: SwapWorld, memory?: Browser['memory']): Promise<Browser> {
  const page = browserFor(world, memory === undefined ? {} : { memory });
  page.controller.resume();
  await page.controller.settled();
  return page;
}

async function signedSwap(options: SwapWorldOptions = {}) {
  const sheet = await onTheSheet(options);
  sheet.world.jupiter.execute = 'network';
  await approve(sheet.browser);
  const { target, follow } = at(sheet.browser, 'confirming');
  return { ...sheet, target, follow };
}

/** The user's one open swap, as the server lists it. */
async function openSwap(browser: Browser) {
  const listed = await browser.api.list();
  if (listed.kind !== 'ok' || listed.value.kind !== 'ok') throw new Error('no list');
  const [first] = listed.value.value.swaps;
  if (first === undefined) throw new Error('nothing open');
  return first;
}

describe('after a reload: a swap signed in this browser', () => {
  it('is followed as its own, with the bound, payer and slot kept with the signature', async () => {
    const { world, browser, follow, target } = await signedSwap();
    const page = await reload(world, browser.memory);
    const resumed = at(page, 'confirming');
    expect(resumed.follow).toMatchObject({ signature: follow.signature, signedWire: null });
    const { proposalId, lifeBound, fromSlot, expiresAt } = target;
    expect(resumed.target).toEqual({
      proposalId,
      lifeBound,
      fromSlot,
      expiresAt,
      swap: null,
      ownSignature: true,
      walletPays: true,
      pendingOnServer: false,
    });
    expect([page.signs, page.api.submits]).toEqual([0, 0]);
    pastTheBound(world);
    await read(page);
    expect(at(page, 'failed').failure).toBe('expired_unlanded');
    expect(browser.memory.recall(proposalId)?.verdict).toBe('never');
  });

  it('ends at once as what it was already known to be', async () => {
    const { world, browser, proposalId } = await signedSwap();
    const record = browser.memory.recall(proposalId);
    if (record === null) throw new Error('nothing kept');
    browser.memory.remember(proposalId, { ...record, verdict: 'final' });
    const page = await reload(world, browser.memory);
    expect(at(page, 'swapped').transactionId).toBe(record.signature);
  });

  it('is told apart from one the server never got: calling that off again is then allowed', async () => {
    const { world, browser, proposalId } = await onTheSheet({ payer: 'jupiter' });
    vi.spyOn(browser.api, 'submit').mockResolvedValue(unavailable());
    vi.spyOn(browser.api, 'cancel').mockResolvedValue(unavailable());
    await approve(browser);
    expect(statusOf(world, proposalId)).toBe('pending');
    const page = await reload(world, browser.memory);
    expect(at(page, 'confirming').target.pendingOnServer).toBe(true);
    pastTheBound(world);
    await read(page);
    expect(at(page, 'unconfirmed').target.pendingOnServer).toBe(true);
    page.controller.cancel();
    await page.controller.settled();
    expect(at(page, 'unconfirmed').target.pendingOnServer).toBe(false);
    expect(statusOf(world, proposalId)).toBe('cancelled');
    const cancel = vi.spyOn(page.api, 'cancel');
    page.controller.cancel();
    expect(cancel).not.toHaveBeenCalled();
  });
});

describe('after a reload: a swap signed somewhere else', () => {
  it('is followed on the server’s word, which can never prove it did not land', async () => {
    const { world, proposalId, follow } = await signedSwap();
    const page = await reload(world);
    const { target, follow: followed } = at(page, 'confirming');
    expect(followed.signature).toBe(follow.signature);
    expect(target).toMatchObject({
      proposalId,
      ownSignature: false,
      walletPays: false,
      fromSlot: 0n,
      pendingOnServer: false,
    });
    const { lastValidBlockHeight } = await openSwap(page);
    expect(target.lifeBound.toString()).toBe(lastValidBlockHeight);
    pastTheBound(world);
    await read(page);
    at(page, 'unconfirmed');
    expect(page.memory.recall(proposalId)).toBeNull();
  });

  it('ends as swapped once this browser finds it on the chain, and keeps nothing', async () => {
    const { world, proposalId } = await signedSwap();
    const page = await reload(world);
    const id = await land(world);
    world.chain.listing = [{ signature: id, slot: 400_999_000n, err: null, blockTime: null }];
    await read(page);
    expect(at(page, 'swapped').transactionId).toBe(id);
    expect(page.memory.recall(proposalId)).toBeNull();
  });

  it('is not this browser’s own because it signed another one for the same swap', async () => {
    const { world, proposalId } = await signedSwap();
    const page = browserFor(world);
    page.memory.remember(proposalId, {
      signature: strangerId(3),
      lifeBound: 5n,
      walletPays: true,
      fromSlot: 7n,
      verdict: 'never',
    });
    page.controller.resume();
    await page.controller.settled();
    const { lastValidBlockHeight } = await openSwap(page);
    expect(at(page, 'confirming').target).toMatchObject({
      ownSignature: false,
      walletPays: false,
      fromSlot: 0n,
      lifeBound: BigInt(lastValidBlockHeight ?? 0),
    });
  });
});

describe('after a reload: a swap no one has signed', () => {
  it('planned here: Review checks a fresh quote for exactly that swap, and offers it', async () => {
    const { world, browser, proposalId } = await onTheSheet();
    const page = await reload(world, browser.memory);
    expect(at(page, 'waiting').waiting).toMatchObject({
      proposalId,
      ...PLANNED,
      plannedHere: true,
    });
    await freshOrder(world, 15);
    page.controller.review('hi');
    await page.controller.settled();
    const { swap, changed } = at(page, 'ready');
    expect(swap).toMatchObject({
      proposalId,
      language: 'hi',
      choice: { from: 'USDC', to: 'USDT', amount: { value: '10', unit: 'token' } },
    });
    expect(changed).toBe(false);
    await approve(page);
    expect(at(page, 'confirming').target.proposalId).toBe(proposalId);
  });

  it('planned elsewhere, or for another amount: it can only be called off', async () => {
    const { world, browser, proposalId } = await onTheSheet();
    const other = browserFor(world).memory;
    other.markPlanned(proposalId, { ...PLANNED, amount: 9_999_999n });
    for (const memory of [undefined, other]) {
      const page = await reload(world, memory);
      expect(at(page, 'waiting').waiting.plannedHere).toBe(false);
      const requote = vi.spyOn(page.api, 'requote');
      page.controller.review('en');
      await page.controller.settled();
      at(page, 'waiting');
      expect(requote).not.toHaveBeenCalled();
    }
    const page = await reload(world, browser.memory);
    page.controller.cancel();
    await page.controller.settled();
    expect([page.controller.getState().phase, statusOf(world, proposalId)]).toEqual([
      'cancelled',
      'cancelled',
    ]);
  });

  it('signed in another tab since: Review follows that signature, and asks for no quote', async () => {
    const { world, browser, proposalId } = await onTheSheet();
    const page = await reload(world, browser.memory);
    at(page, 'waiting');
    world.jupiter.execute = 'network';
    await approve(browser);
    const requote = vi.spyOn(page.api, 'requote');
    page.controller.review('en');
    await page.controller.settled();
    expect(at(page, 'confirming').follow.signature).toBe(
      browser.memory.recall(proposalId)?.signature,
    );
    expect(at(page, 'confirming').target.pendingOnServer).toBe(true);
    expect(requote).not.toHaveBeenCalled();
  });

  it('is called off, saying why, when there is no fresh quote for it', async () => {
    const { world, browser, proposalId } = await onTheSheet();
    const page = await reload(world, browser.memory);
    world.jupiter.orderStatus = 400;
    page.controller.review('en');
    await page.controller.settled();
    at(page, 'refused');
    expect(statusOf(world, proposalId)).toBe('cancelled');
  });
});

describe('after a reload: which one is picked up', () => {
  it('none when there are none, or they can’t be read; the form stays', async () => {
    const { world } = await onTheForm();
    expect((await reload(world)).controller.getState()).toEqual({ phase: 'idle' });
    const { browser } = await onTheForm();
    vi.spyOn(browser.api, 'list').mockResolvedValue(unavailable());
    browser.controller.resume();
    await browser.controller.settled();
    expect(browser.controller.getState()).toEqual({ phase: 'idle' });
  });

  it('none while something is on screen: that is what the user is doing', async () => {
    const { browser, proposalId } = await onTheSheet();
    const list = vi.spyOn(browser.api, 'list');
    browser.controller.resume();
    await browser.controller.settled();
    expect(list).not.toHaveBeenCalled();
    expect(at(browser, 'ready').swap.proposalId).toBe(proposalId);
  });

  it('a submitted one before one still waiting, whatever their order', async () => {
    const { world, browser, proposalId } = await signedSwap();
    const submitted = await openSwap(browser);
    const waiting = {
      ...submitted,
      proposalId: '3f0f2a9e-5a0b-4f0f-9d5e-2f6f0e6f7a10',
      status: 'pending' as const,
      signature: null,
    };
    const page = browserFor(world);
    vi.spyOn(page.api, 'list').mockResolvedValue(
      ok({ kind: 'ok', value: { swaps: [waiting, submitted] } }),
    );
    page.controller.resume();
    await page.controller.settled();
    expect(at(page, 'confirming').target.proposalId).toBe(proposalId);
  });
});

describe('a new swap refused because three actions already wait', () => {
  /** This page asks for a swap and is refused; `listed` are the ones the server says wait. */
  async function refusedOver(listed: readonly OpenSwap[] | 'fails', signed: string | null = null) {
    const { browser } = await onTheForm();
    if (signed !== null) {
      const record = { signature: strangerId(4), lifeBound: 5n, walletPays: true, fromSlot: 7n };
      browser.memory.remember(signed, { ...record, verdict: null });
    }
    vi.spyOn(browser.api, 'plan').mockResolvedValue(
      ok({ kind: 'refused', error: { error: 'too_many_pending' } }),
    );
    vi.spyOn(browser.api, 'list').mockResolvedValue(
      listed === 'fails' ? unavailable() : ok({ kind: 'ok', value: { swaps: [...listed] } }),
    );
    const amount = { value: '10', unit: 'token' } as const;
    browser.controller.start({ from: 'USDC', to: 'USDT', amount }, 'en');
    await browser.controller.settled();
    return browser.controller.getState();
  }

  async function waitingSwap(n: number): Promise<OpenSwap> {
    const { browser } = await onTheSheet();
    const proposalId = `3f0f2a9e-5a0b-4f0f-9d5e-2f6f0e6f7a1${String(n)}`;
    return { ...(await openSwap(browser)), proposalId };
  }

  it('shows one of them, to review or cancel', async () => {
    const [first, second] = [await waitingSwap(1), await waitingSwap(2)];
    const state = await refusedOver([first, second]);
    expect(state.phase === 'waiting' && state.waiting.proposalId).toBe(first.proposalId);
  });

  it('never shows one signed here, nor one on its way', async () => {
    const [first, second, third] = [
      await waitingSwap(1),
      await waitingSwap(2),
      await waitingSwap(3),
    ];
    const listed = [first, { ...second, status: 'submitted' as const }, third];
    const state = await refusedOver(listed, first.proposalId);
    expect(state.phase === 'waiting' && state.waiting.proposalId).toBe(third.proposalId);
  });

  it('keeps the reason on the form when they are sends, or can’t be listed', async () => {
    const refused = {
      phase: 'refused',
      refusal: { kind: 'server', error: { error: 'too_many_pending' } },
    };
    expect(await refusedOver([])).toEqual(refused);
    expect(await refusedOver('fails')).toEqual(refused);
  });
});
