import { getBase64Encoder, getTransactionDecoder } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import type { SendLock } from '@/features/send/send-lock';
import { bytesAddress } from '@/features/send/test/chain-fixtures';
import type { SwapChoice } from '../approval';
import { worseThan } from '../approval';
import { pageSwapMemory, type SwapMemory } from '../swap-memory';
import { browserFor, type Browser } from './browser-harness';
import { MINIMUM, swapWire } from './swap-fixtures';
import {
  landedOf,
  makeSwapWorld,
  strangerId,
  strangersInto,
  type SwapWorld,
  type SwapWorldOptions,
} from './swap-world';

const CHOICE: SwapChoice = { from: 'USDC', to: 'USDT', amount: { value: '10', unit: 'token' } };

async function ready(options: SwapWorldOptions = {}) {
  const world = await makeSwapWorld(options);
  const browser = browserFor(world);
  browser.controller.start(CHOICE, 'en');
  await browser.controller.settled();
  return { world, browser };
}

async function read(browser: Browser): Promise<void> {
  browser.timers.runAll();
  await browser.controller.settled();
}

function orderWire(world: SwapWorld): string {
  const [order] = world.jupiter.orders;
  if (order === undefined) throw new Error('no order');
  return order.wire;
}

/** The wire as it landed: the sponsor's slot (the first) filled. */
function sponsorSigned(wire: string): string {
  const bytes = Uint8Array.from(getBase64Encoder().encode(wire));
  bytes.fill(7, 1, 65);
  return Buffer.from(bytes).toString('base64');
}

function idOf(wire: string): string {
  const transaction = getTransactionDecoder().decode(getBase64Encoder().encode(wire));
  const [first] = Object.keys(transaction.signatures);
  return first === undefined ? '' : first;
}

describe('following a swap someone else paid for, on this browser’s own RPC', () => {
  it('never reads a transaction the server names as the swap unless it carries the wallet’s signature', async () => {
    const { world, browser } = await ready({ payer: 'jupiter' });
    const named = strangerId(3);
    world.jupiter.execute = {
      status: 200,
      body: { status: 'Success', code: 0, signature: named, slot: '1' },
    };
    world.chain.transactions.set(named, await landedOf(world, orderWire(world)));
    world.chain.listing = [{ signature: named, slot: 400_999_000n, err: null, blockTime: null }];
    browser.controller.approve(browser.sign);
    await browser.controller.settled();
    await read(browser);
    expect(browser.controller.getState().phase).toBe('confirming');
    world.chain.base.heights.finalized = 1_000_400n;
    await read(browser);
    expect(browser.controller.getState().phase).toBe('unconfirmed');
  });

  it('reads a few transactions a time and decides nothing until all are read', async () => {
    const { world, browser } = await ready({ payer: 'jupiter' });
    world.jupiter.execute = 'network';
    browser.controller.approve(browser.sign);
    await browser.controller.settled();
    await strangersInto(world, orderWire(world), 6, { slot: 400_999_500n, blockTime: null });
    world.chain.base.heights.finalized = 1_000_400n;
    await read(browser);
    expect(browser.controller.getState().phase).toBe('confirming');
    await read(browser);
    expect(browser.controller.getState().phase).toBe('unconfirmed');
  });

  it('decides nothing while a listed transaction can’t be read', async () => {
    const { world, browser } = await ready({ payer: 'jupiter' });
    world.jupiter.execute = 'network';
    browser.controller.approve(browser.sign);
    await browser.controller.settled();
    world.chain.listing = [
      { signature: strangerId(40), slot: 400_999_500n, err: null, blockTime: null },
    ];
    world.chain.base.heights.finalized = 1_000_400n;
    await read(browser);
    await read(browser);
    expect(browser.controller.getState().phase).toBe('confirming');
  });

  it('decides nothing from a window longer than one reading can list, however much of it was read', async () => {
    const { world, browser } = await ready({ payer: 'jupiter' });
    world.jupiter.execute = 'network';
    browser.controller.approve(browser.sign);
    await browser.controller.settled();
    // 205 inside the window: four pages of 50 hold the newest 200, read 5 a time.
    await strangersInto(world, orderWire(world), 205, { slot: 400_999_500n, blockTime: null });
    world.chain.base.heights.finalized = 1_000_400n;
    for (let tick = 0; tick < 45; tick += 1) await read(browser);
    expect(browser.controller.getState()).toMatchObject({ phase: 'confirming', slow: false });
  });

  it('reads past other versions, never taking one for the swap, and decides', async () => {
    const { world, browser } = await ready({ payer: 'jupiter' });
    world.jupiter.execute = 'network';
    browser.controller.approve(browser.sign);
    await browser.controller.settled();
    const [executed] = world.jupiter.executed;
    const at = { slot: 400_999_500n, blockTime: null };
    await strangersInto(world, orderWire(world), 1, { ...at, version: 1n });
    // Labelled version 1, carrying the wallet's own signature exactly as the swap would.
    const lookAlike = await landedOf(world, sponsorSigned(executed?.signedTransaction ?? ''));
    world.chain.answers.set(strangerId(1), { ...lookAlike, version: 1n });
    world.chain.listing.push({ signature: strangerId(1), ...at, err: null });
    await strangersInto(world, orderWire(world), 1, { ...at, from: 2, version: 'legacy' });
    world.chain.base.heights.finalized = 1_000_400n;
    await read(browser);
    await read(browser);
    expect(browser.controller.getState().phase).toBe('unconfirmed');
  });

  it('decides nothing while the window holds a transaction of an unknown version', async () => {
    const { world, browser } = await ready({ payer: 'jupiter' });
    world.jupiter.execute = 'network';
    browser.controller.approve(browser.sign);
    await browser.controller.settled();
    const at = { slot: 400_999_500n, blockTime: null, version: 2n };
    await strangersInto(world, orderWire(world), 1, at);
    world.chain.base.heights.finalized = 1_000_400n;
    for (let tick = 0; tick < 3; tick += 1) await read(browser);
    expect(browser.controller.getState().phase).toBe('confirming');
  });

  it('pages back past 50 newer transactions to find a landed swap', async () => {
    const { world, browser } = await ready({ payer: 'jupiter' });
    world.jupiter.execute = 'network';
    browser.controller.approve(browser.sign);
    await browser.controller.settled();
    const [executed] = world.jupiter.executed;
    const landed = sponsorSigned(executed?.signedTransaction ?? '');
    await strangersInto(world, orderWire(world), 60, { slot: 400_999_800n, blockTime: null });
    const id = idOf(landed);
    world.chain.transactions.set(id, await landedOf(world, landed));
    world.chain.listing.push({ signature: id, slot: 400_999_100n, err: null, blockTime: null });
    for (
      let tick = 0;
      tick < 20 && browser.controller.getState().phase === 'confirming';
      tick += 1
    ) {
      await read(browser);
    }
    expect(browser.controller.getState()).toMatchObject({ phase: 'swapped' });
  });
});

describe('the 15-second rule, after the passkey too', () => {
  it('never posts a signature that came back after its quote went stale: it follows it, then asks again', async () => {
    const { world, browser } = await ready();
    const sign = browser.sign;
    browser.controller.approve(async (checked) => {
      world.now += 41_000;
      return sign(checked);
    });
    await browser.controller.settled();
    expect(world.jupiter.executed).toEqual([]);
    expect(browser.controller.getState()).toMatchObject({ phase: 'confirming' });
    const [first] = world.jupiter.orders;
    if (first === undefined) throw new Error('setup');
    const fresh = await swapWire({ ...world.shape, blockhash: bytesAddress(15) as never });
    world.jupiter.orders = [{ ...first, wire: fresh }];
    world.chain.base.heights.finalized = 1_000_400n;
    await read(browser);
    expect(browser.controller.getState()).toMatchObject({ phase: 'ready' });
    expect(world.jupiter.executed).toEqual([]);
  });
});

/** An exclusive lock by name, as the Web Locks API gives one: each holder waits for the last. */
function memoryLock(): SendLock {
  const tails = new Map<string, Promise<void>>();
  return (name, work) => {
    const run = (tails.get(name) ?? Promise.resolve()).then(work);
    tails.set(
      name,
      run.catch(() => undefined),
    );
    return run;
  };
}

/** Points Jupiter's next order at a fresh blockhash, so a new quote is a new transaction. */
async function freshOrder(world: SwapWorld, seed: number): Promise<void> {
  const [first] = world.jupiter.orders;
  if (first === undefined) throw new Error('setup');
  const wire = await swapWire({ ...world.shape, blockhash: bytesAddress(seed) as never });
  world.jupiter.orders = [{ ...first, wire }];
}

function followed(browser: Browser): { signature: string; lifeBound: bigint } {
  const state = browser.controller.getState();
  if (state.phase !== 'confirming') throw new Error(`not following: ${state.phase}`);
  return { signature: state.follow.signature, lifeBound: state.target.lifeBound };
}

/** Tab B holds the older quote, tab A a fresher one (a later bound); both on one proposal's sheet. */
async function twoTabs() {
  const world = await makeSwapWorld();
  const shared = { memory: pageSwapMemory(), lock: memoryLock() };
  const a = browserFor(world, shared);
  a.controller.start(CHOICE, 'en');
  await a.controller.settled();
  await freshOrder(world, 16);
  const b = browserFor(world, shared);
  b.controller.resume();
  await b.controller.settled();
  b.controller.review('en');
  await b.controller.settled();
  world.chain.base.heights.confirmed += 50n;
  await freshOrder(world, 17);
  await read(a);
  return { world, shared, a, b };
}

describe('two tabs, one fresh signature and one stale', () => {
  it('the stale one never replaces the posted one: it is dropped and the posted one followed', async () => {
    const { world, shared, a, b } = await twoTabs();
    expect([a.controller.getState().phase, b.controller.getState().phase]).toEqual([
      'ready',
      'ready',
    ]);
    world.jupiter.execute = 'network';
    // Both tap Approve; B's passkey comes back last, after its quote went stale.
    let letGo = (): void => undefined;
    const passkey = new Promise<void>((resolve) => {
      letGo = resolve;
    });
    b.controller.approve(async (checked) => {
      await passkey;
      world.now += 41_000;
      return b.sign(checked);
    });
    a.controller.approve(a.sign);
    await a.controller.settled();
    const posted = followed(a);
    letGo();
    await b.controller.settled();
    expect(b.signs).toBe(1);
    expect(b.api.submits).toBe(0);
    expect(followed(b).signature).toBe(posted.signature);
    expect(shared.memory.recall(swapIdOf(a))?.signature).toBe(posted.signature);
    // Past where B's stale signature could land, before A's bound: A can
    // still land, so no tab asks for a new tap.
    world.chain.base.heights.finalized = posted.lifeBound - 10n;
    await read(b);
    expect(b.controller.getState().phase).toBe('confirming');
    expect(world.jupiter.executed).toHaveLength(1);
  });
});

/** A moment of real time: the next turn of the event loop. */
const aMoment = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

/**
 * Local storage as another tab sees it: a write lands a moment later, as a
 * browser syncs storage between tabs, but well within a post's round trip.
 */
function laggingView(shared: SwapMemory): SwapMemory {
  return {
    ...shared,
    remember: (proposalId, record) => {
      setTimeout(() => {
        shared.remember(proposalId, record);
      }, 0);
    },
  };
}

/** The post takes a round trip: a moment before the server answers. */
function postsAfterAMoment(browser: Browser): void {
  const { api } = browser;
  const submit = api.submit.bind(api);
  Object.assign(api, {
    submit: async (...args: Parameters<typeof submit>) => {
      await aMoment();
      await aMoment();
      return submit(...args);
    },
  });
}

/** Tab B's quote from NOW, tab A's from 30 seconds later: at NOW + 45 s, B's is stale and A's fresh. */
async function racingTabs() {
  const world = await makeSwapWorld();
  const memory = pageSwapMemory();
  const lock = memoryLock();
  const a = browserFor(world, { memory: laggingView(memory), lock });
  a.controller.start(CHOICE, 'en');
  await a.controller.settled();
  await freshOrder(world, 16);
  const b = browserFor(world, { memory: laggingView(memory), lock });
  b.controller.resume();
  await b.controller.settled();
  b.controller.review('en');
  await b.controller.settled();
  world.now += 30_000;
  world.chain.base.heights.confirmed += 50n;
  await freshOrder(world, 17);
  await read(a);
  return { world, memory, a, b };
}

describe('two tabs whose passkeys answer in the same moment, one quote fresh and one stale', () => {
  it('take turns on the proposal’s lock: the stale one follows the posted one', async () => {
    const { world, memory, a, b } = await racingTabs();
    world.jupiter.execute = 'network';
    postsAfterAMoment(a);
    let letGo = (): void => undefined;
    const passkeys = new Promise<void>((resolve) => {
      letGo = resolve;
    });
    a.controller.approve(async (checked) => {
      await passkeys;
      return a.sign(checked);
    });
    b.controller.approve(async (checked) => {
      await passkeys;
      return b.sign(checked);
    });
    world.now += 15_000;
    letGo();
    await Promise.all([a.controller.settled(), b.controller.settled()]);
    await aMoment();
    const posted = followed(a);
    expect([a.api.submits, b.api.submits, b.signs]).toEqual([1, 0, 1]);
    expect(followed(b).signature).toBe(posted.signature);
    expect(memory.recall(swapIdOf(a))?.signature).toBe(posted.signature);
  });
});

function swapIdOf(browser: Browser): string {
  const state = browser.controller.getState();
  if (state.phase !== 'confirming') throw new Error('not following');
  return state.target.proposalId;
}

describe('a worse fresh quote', () => {
  it('holds Approve for a moment, so a tap meant for the old quote can’t sign the new one', async () => {
    const { world, browser } = await ready();
    const [first] = world.jupiter.orders;
    if (first === undefined) throw new Error('setup');
    const worse = await swapWire({ ...world.shape, blockhash: bytesAddress(14) as never });
    world.jupiter.orders = [{ ...first, wire: worse, minimum: MINIMUM - 5n }];
    // Only the refresh timer: the hold's timer must not have run yet.
    const refresh = browser.timers.pending.splice(0);
    for (const each of refresh) if (!each.cancelled) each.task();
    await browser.controller.settled();
    expect(browser.controller.getState()).toMatchObject({ phase: 'ready', held: true });
    browser.controller.approve(browser.sign);
    await browser.controller.settled();
    expect(browser.signs).toBe(0);
  });
});

describe('worseThan', () => {
  const approval = {
    kind: 'swap' as const,
    wallet: bytesAddress(1),
    input: { token: 'USDC' as const, maxAmount: 10n },
    output: { token: 'USDT' as const, minAmount: 9n },
    maxFeesAndTips: 0n,
    maxAccountDeposit: 0n,
    maxRoutingFeeBps: 2,
  };

  it('asks again when the wallet now pays a fee someone else paid, and not the other way', () => {
    expect(worseThan(approval, approval, { next: true, shown: false })).toBe(true);
    expect(worseThan(approval, approval, { next: false, shown: true })).toBe(false);
    expect(worseThan(approval, approval, { next: true, shown: true })).toBe(false);
  });

  it('asks again for a lower minimum or a higher fee', () => {
    const pays = { next: false, shown: false };
    expect(
      worseThan({ ...approval, output: { token: 'USDT', minAmount: 8n } }, approval, pays),
    ).toBe(true);
    expect(worseThan({ ...approval, maxRoutingFeeBps: 3 }, approval, pays)).toBe(true);
  });
});
