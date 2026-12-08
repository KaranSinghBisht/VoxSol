import { getBase64Encoder, getTransactionDecoder } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { bytesAddress } from '@/features/send/test/chain-fixtures';
import type { SwapChoice } from '../approval';
import { worseThan } from '../approval';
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
