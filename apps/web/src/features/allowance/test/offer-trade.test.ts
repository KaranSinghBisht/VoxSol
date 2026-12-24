// A swap from the allowance: the route VoxSol's server finds, the checks on
// it, and the tap. Jupiter's own program is not here, so the simulation and
// the landing are the test's; everything else is the real app on the real
// Swig program.

import { getBase64Decoder, type Address } from '@solana/kit';
import { findAllowanceTokenAccount } from '@voxsol/allowance';
import { DOLLAR, USDC, USDT, WSOL } from '@voxsol/allowance/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Sentence } from '../spend/offer-model';
import type { TradeOffer } from '../spend/offer-props';
import { allowanceBrowser, type AllowanceBrowser } from './browser-world';
import {
  ANSWERED,
  CLAIM,
  journalNow,
  offerProps,
  ROUTE,
  SCREEN,
  showOffer,
  type OfferPage,
} from './offer-page';
import { moved, SIMULATION_FAILED, type Delta } from './spend-craft';
import { routeInstruction } from './spend-route';

vi.mock('@privy-io/react-auth', () => ({ getAccessToken: () => Promise.resolve('session-token') }));

const ASK = '11111111-1111-4111-8111-111111111111';
let browser: AllowanceBrowser;
let wallet: Address;
let at: Record<'SOL' | 'USDC' | 'USDT', Address>;
beforeEach(async () => {
  browser = await allowanceBrowser();
  wallet = browser.beta.plan.accounts.wallet;
  at = {
    SOL: await findAllowanceTokenAccount(wallet, WSOL),
    USDC: await findAllowanceTokenAccount(wallet, USDC),
    USDT: await findAllowanceTokenAccount(wallet, USDT),
  };
});

/** One USDC for one USDT, through the exchanges named. */
function routed(over: Record<string, unknown> = {}, destination = at.USDT) {
  const swap = routeInstruction({
    wallet,
    source: at.USDC,
    destination,
    sourceMint: USDC,
    destinationMint: USDT,
    inAmount: DOLLAR,
    quotedOutAmount: DOLLAR,
  });
  return {
    inputMint: USDC,
    outputMint: USDT,
    inAmount: '1000000',
    outAmount: '1000000',
    minimum: '1000000',
    venues: ['Meteora DLMM'],
    setup: [],
    swap: { ...swap, data: getBase64Decoder().decode(swap.data) },
    cleanup: null,
    other: [],
    tables: {},
    ...over,
  };
}

const DOLLARS = (): Delta[] => [
  { at: at.USDC, tokens: -DOLLAR },
  { at: at.USDT, tokens: DOLLAR },
];

const show = (over: Partial<TradeOffer> = {}, requestId: string | null = null) =>
  showOffer(
    browser,
    offerProps(browser, {
      trade: { from: 'USDC', to: 'USDT', value: '1', unit: 'token', ...over },
      requestId,
    }),
  );

/** Presses the button, and answers the routes it asks for one after another. */
async function opened(page: OfferPage, answers: readonly unknown[]): Promise<unknown[]> {
  const { onOpen } = await page.button();
  await page.hook.act(onOpen);
  const bodies: unknown[] = [];
  for (const body of answers) {
    const asked = await page.asked(ROUTE);
    bodies.push(asked.body);
    await page.hook.act(() => {
      asked.answer(200, body);
    });
  }
  return bodies;
}

const routesAsked = () => browser.server.filter((row) => row.path === ROUTE).length;

describe('swapping from the allowance', () => {
  it('goes from the button to a swap Solana has confirmed', async () => {
    browser.node.setCraft(moved(browser.beta.svm, DOLLARS()));
    browser.node.decide = () => true;
    const page = await show();
    expect(await page.button()).toMatchObject({ left: 3n * DOLLAR, symbol: 'USDC' });
    // The allowance's own wallet is the taker, not the person's.
    expect(await opened(page, [routed()])).toEqual([
      { inputMint: USDC, outputMint: USDT, amount: '1000000', taker: wallet },
    ]);
    await page.hook.until((now) => now.kind === 'sheet');
    const { machine, name } = page.sheet();
    expect(name).toBeNull();
    expect(machine).toMatchObject({ kind: 'trade', phase: 'sheet', screen: 'none' });
    expect(machine.canApprove).toBe(true);
    expect(machine.permit?.summary.spend).toMatchObject({
      amount: DOLLAR,
      minimum: DOLLAR,
      outputMint: USDT,
      contact: null,
      leftAfter: 2n * DOLLAR,
    });
    await page.approve();
    const answered = await page.asked(ANSWERED);
    await page.hook.act(() => {
      answered.answer(200, { outcome: 'none' });
    });
    await page.says('confirmed');
    expect(browser.node.sent).toHaveLength(1);
    expect(routesAsked()).toBe(1);
    expect(browser.server.map((row) => row.path)).not.toContain(SCREEN);
    expect(await journalNow()).toEqual({ status: 'empty' });
  });

  it('says the swap failed when it landed and failed', async () => {
    browser.node.setCraft(moved(browser.beta.svm, DOLLARS()));
    browser.node.decide = () => false;
    const page = await show();
    await opened(page, [routed()]);
    await page.hook.until((now) => now.kind === 'sheet');
    await page.approve();
    await page.says('failed');
    expect(await journalNow()).toEqual({ status: 'empty' });
  });

  it('claims a request in rupees of SOL with the prices it was sized from', async () => {
    const sold = 6_529_418n;
    const swap = routeInstruction({
      wallet,
      source: at.SOL,
      destination: at.USDC,
      sourceMint: WSOL,
      destinationMint: USDC,
      inAmount: sold,
      quotedOutAmount: 979_000n,
    });
    browser.node.setCraft(
      moved(browser.beta.svm, [
        { at: at.SOL, tokens: -sold, lamports: -sold },
        { at: at.USDC, tokens: 979_000n },
      ]),
    );
    const page = await show({ from: 'SOL', to: 'USDC', value: '100', unit: 'inr' }, ASK);
    const body = {
      ...routed({ inputMint: WSOL, outputMint: USDC, inAmount: sold.toString() }),
      swap: { ...swap, data: getBase64Decoder().decode(swap.data) },
      outAmount: '979000',
      minimum: '975000',
    };
    expect(await opened(page, [body])).toMatchObject([{ amount: sold.toString() }]);
    await page.hook.until((now) => now.kind === 'sheet');
    await page.approve();
    expect((await page.asked(CLAIM)).body).toMatchObject({
      requestId: ASK,
      baseUnits: sold.toString(),
      sol: { price: '15000000000', conf: '15000000', portfolio: '15000000000' },
    });
  });

  it('checks the same route again at the tap, and refuses it once it fails', async () => {
    browser.node.setCraft(moved(browser.beta.svm, DOLLARS()));
    const page = await show();
    await opened(page, [routed()]);
    await page.hook.until((now) => now.kind === 'sheet');
    browser.node.setCraft(() => SIMULATION_FAILED);
    await page.approve();
    await page.hook.until(() => page.sheet().machine.phase === 'refused');
    expect(page.sheet().machine.code).toBe('simulation_failed');
    expect(routesAsked()).toBe(1);
    expect(browser.node.sent).toHaveLength(0);
  });
});

describe('a route that does not work', () => {
  it('asks again without the exchanges that failed', async () => {
    const works = moved(browser.beta.svm, DOLLARS());
    let tries = 0;
    browser.node.setCraft((addresses) => {
      tries += 1;
      return tries === 1 ? SIMULATION_FAILED : works(addresses);
    });
    const page = await show();
    const [first, second] = await opened(page, [routed(), routed({ venues: ['Orca V2'] })]);
    expect(first).not.toHaveProperty('exclude');
    expect(second).toMatchObject({ exclude: ['Meteora DLMM'] });
    await page.hook.until((now) => now.kind === 'sheet');
    expect(page.sheet().machine.canApprove).toBe(true);
  });

  it('gives up after three', async () => {
    browser.node.setCraft(() => SIMULATION_FAILED);
    const page = await show();
    const answers = [routed(), routed({ venues: ['Orca V2'] }), routed({ venues: ['Raydium'] })];
    const [, , third] = await opened(page, answers);
    expect(third).toMatchObject({ exclude: ['Meteora DLMM', 'Orca V2'] });
    await page.says('wouldFail');
    expect(await page.button()).toMatchObject({ sentence: 'wouldFail' });
    expect(routesAsked()).toBe(3);
  });

  it('gives up when the next would be the same route', async () => {
    browser.node.setCraft(() => SIMULATION_FAILED);
    const page = await show();
    await opened(page, [routed(), routed()]);
    await page.says('wouldFail');
    expect(routesAsked()).toBe(2);
  });

  it('stops at once when it pays somebody else', async () => {
    browser.node.setCraft(moved(browser.beta.svm, DOLLARS()));
    const page = await show();
    await opened(page, [routed({}, browser.friend)]);
    await page.says('checkRefused');
    expect(routesAsked()).toBe(1);
    expect(browser.node.calls).not.toContain('simulateTransaction');
  });

  // An answer that is not a route at all is as good as none, and worth another try.
  it.each<[string, Sentence, () => unknown]>([
    ['another token sold', 'notSent', () => routed({ inputMint: WSOL })],
    ['another token bought', 'notSent', () => routed({ outputMint: WSOL })],
    ['another amount', 'notSent', () => routed({ inAmount: '1000001' })],
    ['an unreadable swap', 'notSent', () => routed({ swap: { ...routed().swap, data: '*' } })],
    ['an extra field', 'notReady', () => routed({ feeAccount: wallet })],
    ['nothing', 'notReady', () => ({})],
  ])('is not used when the answer has %s', async (_what, sentence, body) => {
    const page = await show();
    await opened(page, [body()]);
    await page.says(sentence);
    expect(routesAsked()).toBe(1);
    expect(browser.node.calls).not.toContain('simulateTransaction');
  });

  it('is worth another try when the server has none just now', async () => {
    const page = await show();
    const { onOpen } = await page.button();
    await page.hook.act(onOpen);
    const asked = await page.asked(ROUTE);
    await page.hook.act(() => {
      asked.answer(502, { error: 'no_route' });
    });
    await page.says('notReady');
    expect(await page.button()).toMatchObject({ sentence: 'notReady' });
    expect(routesAsked()).toBe(1);
  });

  it('is dropped when the page goes', async () => {
    const page = await show();
    const { onOpen } = await page.button();
    await page.hook.act(onOpen);
    const asked = await page.asked(ROUTE);
    await page.hook.leave();
    expect(asked.dropped()).toBe(true);
  });
});
