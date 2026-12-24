import { getBase58Decoder, getBase64Encoder, getTransactionDecoder } from '@solana/kit';
import { bytesAddress } from '@/features/send/test/chain-fixtures';
import type { SwapChoice } from '../approval';
import type { SwapControllerDeps } from '../swap-flow';
import type { SwapState } from '../swap-state';
import { browserFor, type Browser } from './browser-harness';
import type { OrderShape } from './fake-jupiter';
import { swapWire } from './swap-fixtures';
import { landedOf, makeSwapWorld, type SwapWorld, type SwapWorldOptions } from './swap-world';

/** What the swap path tests share: a browser on the form or the sheet, and the steps a test takes. */

export const CHOICE: SwapChoice = {
  from: 'USDC',
  to: 'USDT',
  amount: { value: '10', unit: 'token' },
};

/** A browser on the form. */
export async function onTheForm(
  options: SwapWorldOptions = {},
  overrides: Partial<SwapControllerDeps> = {},
) {
  const world = await makeSwapWorld(options);
  return { world, browser: browserFor(world, overrides) };
}

/** A browser with a checked quote on the sheet, ready for the tap. */
export async function onTheSheet(
  options: SwapWorldOptions = {},
  overrides: Partial<SwapControllerDeps> = {},
) {
  const { world, browser } = await onTheForm(options, overrides);
  browser.controller.start(CHOICE, 'en');
  await browser.controller.settled();
  return { world, browser, proposalId: at(browser, 'ready').swap.proposalId };
}

/** The state, which must be at `phase`. */
export function at<P extends SwapState['phase']>(
  browser: Browser,
  phase: P,
): Extract<SwapState, { phase: P }> {
  const state = browser.controller.getState();
  if (state.phase !== phase) throw new Error(`at ${state.phase}, not ${phase}`);
  return state as Extract<SwapState, { phase: P }>;
}

/** Every timer due now runs, and what it started ends. */
export async function read(browser: Browser, times = 1): Promise<void> {
  for (let time = 0; time < times; time += 1) {
    browser.timers.runAll();
    await browser.controller.settled();
  }
}

/** The tap, signed at once, and the first reading after it. */
export async function approve(browser: Browser): Promise<void> {
  browser.controller.approve(browser.sign);
  await browser.controller.settled();
}

/** Points Jupiter's next order at a blockhash of its own, so a new quote is a new transaction. */
export async function freshOrder(
  world: SwapWorld,
  seed: number,
  over: Partial<OrderShape> = {},
): Promise<void> {
  const [first] = world.jupiter.orders;
  if (first === undefined) throw new Error('no order');
  const wire = await swapWire({ ...world.shape, blockhash: bytesAddress(seed) as never });
  world.jupiter.orders = [{ ...first, wire, ...over }];
}

export const statusOf = (world: SwapWorld, proposalId: string) =>
  world.store.proposals.get(proposalId)?.status;

/** The finalized chain, past the last block the swap could land in. */
export function pastTheBound(world: SwapWorld): void {
  world.chain.base.heights.finalized = 1_000_400n;
}

/** The signatures on a transaction, in its own order: the fee payer's first. */
export function signaturesOf(wire: string): string[] {
  const { signatures } = getTransactionDecoder().decode(getBase64Encoder().encode(wire));
  return Object.values(signatures).map((bytes) =>
    bytes === null ? '' : getBase58Decoder().decode(bytes),
  );
}

/** The one transaction this swap posted, as it was signed. */
export function posted(world: SwapWorld): string {
  const [only, ...more] = world.jupiter.executed;
  if (only === undefined || more.length > 0) throw new Error('not posted once');
  return only.signedTransaction;
}

/** The posted swap lands on the finalized chain; its ID. */
export async function land(world: SwapWorld, options: { failed?: boolean } = {}): Promise<string> {
  const wire = posted(world);
  const [id = ''] = signaturesOf(wire);
  const failed = options.failed === true;
  world.chain.base.landed.set(id, { state: 'finalized', slot: 400_999_000n, failed });
  world.chain.transactions.set(id, await landedOf(world, wire, { failed }));
  return id;
}
