// The two hooks that join Send and Swap to the page: which token, check,
// clock, memory and chain their controllers really get. The controllers
// themselves are tested with stand-ins elsewhere.

import type { Address } from '@solana/kit';
import { checkTransaction } from '@voxsol/solana/verify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserChain } from '@/features/chain/browser-chain';
import { createSwapController, type SwapController } from '@/features/swap/swap-controller';
import { useSwapController } from '@/features/swap/use-swap-controller';
import { fakeServer, type Asked } from '@/testing/fake-server';
import { runHook } from '@/testing/run-hook';
import { createSendController, type SendController } from '../send-controller';
import { createSendSlot } from '../send-slot';
import { LIFE_LAG_BLOCKS } from '../send-state';
import { useSendController } from '../use-send-controller';

vi.mock('@privy-io/react-auth', () => ({ getAccessToken: () => Promise.resolve('session-token') }));
vi.mock('@voxsol/solana/verify', async (load) => ({
  ...(await load<object>()),
  checkTransaction: vi.fn(),
}));
vi.mock('../send-controller', async (load) => {
  const real = await load<{ createSendController: typeof createSendController }>();
  return { ...real, createSendController: vi.fn(real.createSendController) };
});
vi.mock('@/features/swap/swap-controller', async (load) => {
  const real = await load<{ createSwapController: typeof createSwapController }>();
  return { ...real, createSwapController: vi.fn(real.createSwapController) };
});

const WALLET = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU' as Address;
const PROPOSAL = '3f0f2a9e-5a0b-4f0f-9d5e-2f6f0e6f7a10';
const SIGNATURE = '5'.repeat(88);
const SENT = { signature: SIGNATURE, lifeBound: 9n, verdict: null };
const SWAPPED = { ...SENT, walletPays: true, fromSlot: 5n };
const blockhash = vi.fn(() =>
  Promise.resolve({ ok: true, value: { lastValidBlockHeight: 1_000n } }),
);
const readOracle = vi.fn(() => Promise.resolve('oracle'));
const CHAIN = {
  check: { name: 'this browser’s own check' },
  simulationSlot: () => 77n,
  getLatestBlockhash: blockhash,
  readOracle,
} as unknown as BrowserChain;

/** Local storage, in a map. */
function deviceStorage() {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => items.set(key, value),
    removeItem: (key: string) => items.delete(key),
  };
}

let asked: Asked[];
beforeEach(() => {
  vi.clearAllMocks();
  asked = fakeServer();
  vi.stubGlobal('window', { localStorage: deviceStorage() });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const KINDS = [
  {
    name: 'useSendController',
    path: '/api/sends',
    none: { sends: [] },
    section: () => {
      const slot = createSendSlot<SendController>(WALLET);
      return () =>
        runHook(() => useSendController({ wallet: WALLET, chain: CHAIN, slot }), undefined);
    },
    deps: () => vi.mocked(createSendController).mock.calls.map(([deps]) => deps),
    remember: () =>
      vi.mocked(createSendController).mock.calls.at(-1)?.[0].signed.remember(PROPOSAL, SENT),
    recall: () => vi.mocked(createSendController).mock.calls.at(-1)?.[0].signed.recall(PROPOSAL),
    made: SENT,
  },
  {
    name: 'useSwapController',
    path: '/api/swaps',
    none: { swaps: [] },
    section: () => {
      const slot = createSendSlot<SwapController>(WALLET);
      return () =>
        runHook(() => useSwapController({ wallet: WALLET, chain: CHAIN, slot }), undefined);
    },
    deps: () => vi.mocked(createSwapController).mock.calls.map(([deps]) => deps),
    remember: () =>
      vi.mocked(createSwapController).mock.calls.at(-1)?.[0].memory.remember(PROPOSAL, SWAPPED),
    recall: () => vi.mocked(createSwapController).mock.calls.at(-1)?.[0].memory.recall(PROPOSAL),
    made: SWAPPED,
  },
];

describe.each(KINDS)('$name', ({ path, none, section, deps, remember, recall, made }) => {
  it('asks for what is still open each time the section opens, with the session’s token', async () => {
    const open = section();
    const first = await open();
    expect(first.now().state).toEqual({ phase: 'idle' });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ method: 'GET', path, authorization: 'Bearer session-token' });
    await first.act(() => asked[0]?.answer(200, none));
    await first.leave();
    const again = await open();
    expect(again.now().controller).toBe(first.now().controller);
    expect([deps().length, asked.length]).toEqual([1, 2]);
  });

  it('draws what the controller comes to', async () => {
    const hook = await section()();
    await hook.act(() => {
      hook.now().controller.reset();
    });
    const before = hook.all.length;
    const seen: string[] = [];
    hook.now().controller.subscribe(() => seen.push(hook.now().controller.getState().phase));
    await hook.act(() => {
      const start = hook.now().controller.start as (...input: unknown[]) => void;
      start({ token: 'SOL', from: 'SOL', to: 'USDC', amount: 1n, contact: {} }, 'en');
    });
    expect(seen.length).toBeGreaterThan(0);
    expect(hook.all.length).toBeGreaterThan(before);
    expect(hook.now().state).toBe(hook.now().controller.getState());
  });

  it('checks on this browser’s own chain, for this wallet, and times on real clocks', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: 5_000 });
    await section()();
    const [given] = deps();
    if (given === undefined) throw new Error('no controller was made');
    expect([given.wallet, given.chain]).toEqual([WALLET, CHAIN]);
    void given.check('wire', 'approval' as never);
    expect(checkTransaction).toHaveBeenCalledWith('wire', 'approval', CHAIN.check);
    expect(await given.lifeBound()).toBe(1_000n + LIFE_LAG_BLOCKS);
    expect(blockhash).toHaveBeenCalledWith(77n);
    expect(given.now()).toBe(5_000);
    const ran: string[] = [];
    given.schedule(() => ran.push('kept'), 300);
    const cancel = given.schedule(() => ran.push('cancelled'), 300);
    cancel();
    vi.advanceTimersByTime(299);
    expect(ran).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(ran).toEqual(['kept']);
  });

  it('keeps a signature it made on the device, so a reload can still settle it', async () => {
    await section()();
    remember();
    await section()();
    expect(recall()).toEqual(made);
  });

  it('still opens, and remembers for the page, where the browser gives no storage', async () => {
    const blocked = {
      get localStorage(): Storage {
        throw new DOMException('denied', 'SecurityError');
      },
    };
    for (const page of [blocked, { localStorage: null }]) {
      vi.stubGlobal('window', page);
      const hook = await section()();
      expect(hook.now().state).toEqual({ phase: 'idle' });
      remember();
      expect(recall()).toEqual(made);
    }
  });
});

it('gives a swap this browser’s own price reads', async () => {
  const slot = createSendSlot<SwapController>(WALLET);
  await runHook(() => useSwapController({ wallet: WALLET, chain: CHAIN, slot }), undefined);
  const deps = vi.mocked(createSwapController).mock.calls[0]?.[0];
  expect(deps?.simulationSlot()).toBe(77n);
  expect(await deps?.readOracle(80n)).toBe('oracle');
  expect(readOracle).toHaveBeenCalledWith(80n);
});
