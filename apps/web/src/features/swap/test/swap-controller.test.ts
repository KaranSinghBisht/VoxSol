import { getBase58Decoder, getBase64Encoder, getTransactionDecoder } from '@solana/kit';
import { describe, expect, it } from 'vitest';
import { bytesAddress } from '@/features/send/test/chain-fixtures';
import type { SwapChoice } from '../approval';
import { browserFor, type Browser } from './browser-harness';
import { MINIMUM, PROMISED, swapWire } from './swap-fixtures';
import { landedOf, makeSwapWorld, type SwapWorld, type SwapWorldOptions } from './swap-world';

const CHOICE: SwapChoice = { from: 'USDC', to: 'USDT', amount: { value: '10', unit: 'token' } };

async function ready(options: SwapWorldOptions = {}) {
  const world = await makeSwapWorld(options);
  const browser = browserFor(world);
  browser.controller.start(CHOICE, 'en');
  await browser.controller.settled();
  return { world, browser };
}

function signatureAt(wire: string, slot: number): string {
  const transaction = getTransactionDecoder().decode(getBase64Encoder().encode(wire));
  const bytes = Object.values(transaction.signatures)[slot];
  return bytes ? getBase58Decoder().decode(bytes) : '';
}

/** Approve, let the submit and the first reading run. */
async function approve(browser: Browser): Promise<void> {
  browser.controller.approve(browser.sign);
  await browser.controller.settled();
}

/** One more round of reads after the chain moved. */
async function read(browser: Browser): Promise<void> {
  browser.timers.runAll();
  await browser.controller.settled();
}

function submittedWire(world: SwapWorld): string {
  const [executed] = world.jupiter.executed;
  if (executed === undefined) throw new Error('nothing executed');
  return executed.signedTransaction;
}

describe('the swap controller, whole path, against the server steps and a faked chain', () => {
  it('offers the sheet from its own check, then swaps and ends on this browser’s own RPC', async () => {
    const { world, browser } = await ready();
    const sheet = browser.controller.getState();
    if (sheet.phase !== 'ready') throw new Error(sheet.phase);
    expect(sheet.swap.approval.output.minAmount).toBe(PROMISED);
    expect(sheet.swap.walletPays).toBe(true);
    expect(sheet.swap.preview.text.length).toBeGreaterThan(0);
    await approve(browser);
    expect(browser.controller.getState().phase).toBe('confirming');
    const signed = submittedWire(world);
    const id = signatureAt(signed, 0);
    world.chain.base.landed.set(id, { state: 'finalized', slot: 400_999_000n, failed: false });
    world.chain.transactions.set(id, await landedOf(world, signed));
    await read(browser);
    expect(browser.controller.getState()).toMatchObject({ phase: 'swapped', transactionId: id });
    expect(browser.memory.recall(sheet.swap.proposalId)?.verdict).toBe('final');
  });

  it('finds a gasless swap whose /execute answer was lost, among the wallet’s own transactions', async () => {
    const { world, browser } = await ready({ payer: 'jupiter' });
    world.jupiter.execute = 'network';
    await approve(browser);
    const signed = submittedWire(world);
    const landed = Uint8Array.from(getBase64Encoder().encode(signed));
    landed.fill(7, 1, 65);
    const wire = Buffer.from(landed).toString('base64');
    const id = signatureAt(wire, 0);
    world.chain.transactions.set(id, await landedOf(world, wire));
    world.chain.listing = [{ signature: id, slot: 400_999_000n, err: null, blockTime: null }];
    await read(browser);
    expect(browser.controller.getState()).toMatchObject({ phase: 'swapped', transactionId: id });
  });

  it('never says nothing left the wallet for a gasless swap it can’t find: it couldn’t confirm', async () => {
    const { world, browser } = await ready({ payer: 'jupiter' });
    world.jupiter.execute = 'network';
    await approve(browser);
    world.chain.base.heights.finalized = 1_000_400n;
    await read(browser);
    expect(browser.controller.getState().phase).toBe('unconfirmed');
  });

  it('says nothing left the wallet only for its own signature, proven unlanded, when the wallet pays', async () => {
    const { world, browser } = await ready();
    world.jupiter.execute = { status: 200, body: { status: 'Failed', code: -1005 } };
    await approve(browser);
    world.chain.base.heights.finalized = 1_000_400n;
    await read(browser);
    expect(browser.controller.getState()).toMatchObject({
      phase: 'failed',
      failure: 'expired_unlanded',
    });
  });

  it('follows the signature it already made instead of signing a second time', async () => {
    const { world, browser } = await ready();
    world.jupiter.execute = 'network';
    await approve(browser);
    const again = browserFor(world, { memory: browser.memory });
    again.controller.resume();
    await again.controller.settled();
    expect(again.controller.getState().phase).toBe('confirming');
    expect(again.signs).toBe(0);
    expect(world.jupiter.executed).toHaveLength(1);
  });

  it('asks for a new tap when a fresh quote is worse than the sheet, and not when it is better', async () => {
    const { world, browser } = await ready();
    const [first] = world.jupiter.orders;
    if (first === undefined) throw new Error('setup');
    const better = await swapWire({ ...world.shape, blockhash: bytesAddress(12) as never });
    world.jupiter.orders = [{ ...first, wire: better, minimum: MINIMUM + 5n }];
    await read(browser);
    expect(browser.controller.getState()).toMatchObject({
      phase: 'ready',
      changed: false,
      held: false,
    });
    const worse = await swapWire({ ...world.shape, blockhash: bytesAddress(13) as never });
    world.jupiter.orders = [{ ...first, wire: worse, minimum: MINIMUM - 5n }];
    await read(browser);
    expect(browser.controller.getState()).toMatchObject({
      phase: 'ready',
      changed: true,
      held: true,
    });
  });
});
