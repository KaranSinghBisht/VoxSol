import { getBase64Encoder, getTransactionDecoder } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import type { SendLock } from '@/features/send/send-lock';
import { bytesAddress } from '@/features/send/test/chain-fixtures';
import type { SwapChoice } from '../approval';
import { worseThan } from '../approval';
import { pageSwapMemory } from '../swap-memory';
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
  it('drops a signature whose quote went stale meanwhile: nothing posted or kept, a fresh quote, a new tap, one post', async () => {
    const { world, browser } = await ready();
    const sign = browser.sign;
    browser.controller.approve(async (checked, latest) => {
      const signed = await sign(checked, latest);
      world.now += 41_000;
      await freshOrder(world, 15);
      return signed;
    });
    await browser.controller.settled();
    const state = browser.controller.getState();
    if (state.phase !== 'ready') throw new Error(`not ready: ${state.phase}`);
    const { proposalId } = state.swap;
    expect([browser.signs, browser.api.submits, world.jupiter.executed.length]).toEqual([1, 0, 0]);
    expect(browser.memory.recall(proposalId)).toBeNull();
    browser.controller.approve(browser.sign);
    await browser.controller.settled();
    expect([browser.signs, browser.api.submits, world.jupiter.executed.length]).toEqual([2, 1, 1]);
    expect(browser.memory.recall(proposalId)).not.toBeNull();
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

/**
 * Two tabs on one proposal's sheet sharing this browser's memory and lock,
 * both tapped: B's signature is of a quote from NOW, A's of one from 30
 * seconds later, so at NOW + 45 s B's is stale and A's fresh. /execute
 * never answers, so a post stays unproven.
 */
async function twoTabs(before?: (world: SwapWorld) => Promise<void>) {
  const world = await makeSwapWorld();
  const memory = pageSwapMemory();
  const shared = { memory, lock: memoryLock() };
  const a = browserFor(world, shared);
  a.controller.start(CHOICE, 'en');
  await a.controller.settled();
  await freshOrder(world, 16);
  const b = browserFor(world, shared);
  b.controller.resume();
  await b.controller.settled();
  b.controller.review('en');
  await b.controller.settled();
  const answerB = tapWithHeldSignature(b, () => before?.(world) ?? Promise.resolve());
  world.now += 30_000;
  world.chain.base.heights.confirmed += 50n;
  await freshOrder(world, 17);
  a.timers.runAll();
  await a.controller.settled();
  const answerA = tapWithHeldSignature(a);
  world.now += 15_000;
  world.jupiter.execute = 'network';
  return { world, memory, a, b, answerA, answerB };
}

/** Taps Approve on `browser`: it signs at once, and the signature comes back when `answer` is called. */
function tapWithHeldSignature(
  browser: Browser,
  before: () => Promise<void> = () => Promise.resolve(),
) {
  let answer = (): void => undefined;
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  browser.controller.approve(async (checked, latest) => {
    const signed = await browser.sign(checked, latest);
    await answered;
    await before();
    return signed;
  });
  return answer;
}

describe('two tabs tap Approve on one proposal; B’s signature comes back after its quote went stale', () => {
  it('B first: B’s signature is dropped for a fresh quote, A posts, and B’s new tap follows A’s', async () => {
    const { world, memory, a, b, answerA, answerB } = await twoTabs((each) => freshOrder(each, 18));
    answerB();
    await b.controller.settled();
    const sheet = b.controller.getState();
    if (sheet.phase !== 'ready') throw new Error(`not ready: ${sheet.phase}`);
    expect(memory.recall(sheet.swap.proposalId)).toBeNull();
    answerA();
    await a.controller.settled();
    const posted = followed(a);
    b.controller.approve(b.sign);
    await b.controller.settled();
    expect(followed(b).signature).toBe(posted.signature);
    expect([a.signs, b.signs, a.api.submits, b.api.submits]).toEqual([1, 1, 1, 0]);
    expect(memory.recall(sheet.swap.proposalId)?.signature).toBe(posted.signature);
    expect(world.jupiter.executed).toHaveLength(1);
  });

  it('A first: A posts, and B’s stale signature is dropped while B follows A’s until A can’t land', async () => {
    const { world, memory, a, b, answerA, answerB } = await twoTabs();
    answerA();
    await a.controller.settled();
    const posted = followed(a);
    answerB();
    await b.controller.settled();
    expect(followed(b).signature).toBe(posted.signature);
    expect([a.signs, b.signs, a.api.submits, b.api.submits]).toEqual([1, 1, 1, 0]);
    expect(memory.recall(swapIdOf(a))?.signature).toBe(posted.signature);
    // Past B's quote's bound, before A's: A can still land, so B asks for no new tap.
    world.chain.base.heights.finalized = posted.lifeBound - 10n;
    await read(b);
    expect(b.controller.getState().phase).toBe('confirming');
    expect(world.jupiter.executed).toHaveLength(1);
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

  const cost = { walletPays: false, solOut: 5_000n, deposit: 0n };
  const costs = (next: Partial<typeof cost>, shown: Partial<typeof cost> = {}) => ({
    next: { ...cost, ...next },
    shown: { ...cost, ...shown },
  });

  it('asks again when the wallet now pays a fee someone else paid, and not the other way', () => {
    expect(worseThan(approval, approval, costs({ walletPays: true }))).toBe(true);
    expect(worseThan(approval, approval, costs({}, { walletPays: true }))).toBe(false);
    expect(worseThan(approval, approval, costs({ walletPays: true }, { walletPays: true }))).toBe(
      false,
    );
  });

  it('asks again for a lower minimum or a higher fee rate', () => {
    expect(
      worseThan({ ...approval, output: { token: 'USDT', minAmount: 8n } }, approval, costs({})),
    ).toBe(true);
    expect(worseThan({ ...approval, maxRoutingFeeBps: 3 }, approval, costs({}))).toBe(true);
  });

  it('asks again when more SOL would leave, or more go into new accounts, and not for less', () => {
    expect(worseThan(approval, approval, costs({ solOut: 5_001n }))).toBe(true);
    expect(worseThan(approval, approval, costs({ deposit: 1n }))).toBe(true);
    expect(worseThan(approval, approval, costs({ solOut: 4_999n }))).toBe(false);
    expect(worseThan(approval, approval, costs({}, { deposit: 2_039_280n }))).toBe(false);
  });
});
