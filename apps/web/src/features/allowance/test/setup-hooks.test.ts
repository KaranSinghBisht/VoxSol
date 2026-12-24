// The hooks that drive the setup sheet, run by React: when each step is
// asked for, with what, and what is let go once the sheet has moved on.
// What the steps themselves do is tested in setup-flow and setup-sending.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Holdings } from '@/features/portfolio/holdings';
import type { PortfolioView } from '@/features/portfolio/portfolio-view';
import { runHook } from '@/testing/run-hook';
import type { PinResult } from '../pin';
import { setupPin } from '../setup/chain-pin';
import { knownRents } from '../setup/chain-reads';
import { fieldShape } from '../setup/field-shape';
import { loadLanding } from '../setup/landing';
import { rescanLanding } from '../setup/landing-view';
import { initialSetup, type SetupState } from '../setup/model';
import { readFeed } from '../setup/prices';
import type * as RunActions from '../setup/run-actions';
import { loadPermit, startApprove, storeArmed } from '../setup/run-actions';
import type * as RunExits from '../setup/run-exits';
import { armExits, startExit } from '../setup/run-exits';
import type { LandingView } from '../setup/resume';
import { useAmountFacts, type AmountBase } from '../setup/use-amount';
import { useAllowanceLanding } from '../setup/use-landing';
import { useSetupRun } from '../setup/use-run';
import { useSwigChanged } from '../setup/use-swig-changed';

interface Page {
  readonly chain: { readonly name: string };
  readonly signAllowance: () => Promise<never>;
  view: PortfolioView;
}
const page = vi.hoisted((): Page => ({
  chain: { name: 'this browser’s chain' },
  signAllowance: () => Promise.reject(new Error('not asked for')),
  view: { state: 'loading' },
}));
vi.mock('@/features/chain/chain-provider', () => ({ useBrowserChain: () => page.chain }));
vi.mock('@/features/signing/use-signer', () => ({
  // A new object on every render, as the real one is.
  useSigner: () => ({ signAllowance: page.signAllowance }),
}));
vi.mock('@/features/portfolio/use-portfolio', () => ({
  usePortfolio: () => ({ view: page.view, refresh: () => undefined }),
}));
vi.mock('../setup/run-actions', async (load) => ({
  ...(await load<typeof RunActions>()),
  storeArmed: vi.fn(() => Promise.resolve()),
  loadPermit: vi.fn(() => Promise.resolve()),
  startApprove: vi.fn(() => Promise.resolve()),
}));
vi.mock('../setup/run-exits', async (load) => ({
  ...(await load<typeof RunExits>()),
  armExits: vi.fn(() => Promise.resolve()),
  startExit: vi.fn(),
}));
vi.mock('../setup/landing', () => ({ loadLanding: vi.fn() }));
vi.mock('../setup/chain-pin', () => ({ setupPin: vi.fn() }));
vi.mock('../setup/prices', () => ({ readFeed: vi.fn() }));
vi.mock('../setup/field-shape', () => ({ fieldShape: vi.fn() }));
vi.mock('../setup/chain-reads', () => ({ knownRents: vi.fn() }));

const ASHA = 'did:privy:asha';
const WALLET = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
const OTHER = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
const NO_AMOUNTS = { sol: '', usdc: '', usdt: '' };
const FEED = { quote: 9_000, sol: { price: 200n, conf: 1n, portfolio: 200n } };
const BASE = { feed: FEED, rents: 1n, held: { SOL: 1n, USDC: 1n, USDT: 1n }, transactions: 2 };

beforeEach(() => {
  vi.clearAllMocks();
  page.view = { state: 'loading' };
});

/** Work a test finishes by hand. */
function later<T>() {
  let finish: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => (finish = resolve));
  return {
    promise,
    finish: (value: T) => {
      finish(value);
    },
  };
}

describe('useSetupRun', () => {
  const at = (phase: SetupState['phase'], over: Partial<SetupState> = {}): SetupState => ({
    ...initialSetup(ASHA, WALLET),
    phase,
    ...over,
  });
  const dispatch = vi.fn();
  const input = (state: SetupState, over: Partial<Parameters<typeof useSetupRun>[0]> = {}) => ({
    userId: ASHA,
    wallet: WALLET,
    state,
    dispatch,
    screen: 'sheet',
    amounts: NO_AMOUNTS,
    contacts: [],
    base: BASE as unknown as AmountBase,
    ...over,
  });
  const sheet = (first: Parameters<typeof useSetupRun>[0]) => runHook(useSetupRun, first);

  it('draws up the plan once when the check opens, from what was typed last', async () => {
    const hook = await sheet(input(at('amount')));
    expect(storeArmed).not.toHaveBeenCalled();
    const typed = { ...NO_AMOUNTS, usdc: '5' };
    await hook.render(input(at('check'), { amounts: typed }));
    await hook.render(input(at('check'), { amounts: typed }));
    expect(storeArmed).toHaveBeenCalledTimes(1);
    const [userId, wallet, bag] = vi.mocked(storeArmed).mock.calls[0] ?? [];
    expect([userId, wallet]).toEqual([ASHA, WALLET]);
    expect(bag).toEqual({ amounts: typed, contacts: [], base: BASE, chain: page.chain });
    // Back to the amounts and forward again: a new plan.
    await hook.render(input(at('amount')));
    await hook.render(input(at('check')));
    expect(storeArmed).toHaveBeenCalledTimes(2);
  });

  it('waits for the prices before it draws up a plan', async () => {
    const hook = await sheet(input(at('check'), { base: null }));
    expect(storeArmed).not.toHaveBeenCalled();
    await hook.render(input(at('check')));
    expect(storeArmed).toHaveBeenCalledTimes(1);
  });

  it('asks for each step’s permit once, and again only for the next step or another try', async () => {
    const hook = await sheet(input(at('approve')));
    await hook.render(input(at('approve')));
    const steps = () => vi.mocked(loadPermit).mock.calls.map(([, , step]) => step);
    expect(steps()).toEqual([0]);
    await hook.render(input(at('approve', { attempt: 1 })));
    await hook.render(input(at('approve', { attempt: 1, approvalIndex: 1 })));
    expect(steps()).toEqual([0, 0, 1]);
    await hook.render(input(at('confirming', { approvalIndex: 1 })));
    expect(steps()).toHaveLength(3);
  });

  it('lets go of a permit on its way once the sheet has moved on, or closed', async () => {
    const hook = await sheet(input(at('approve')));
    const live = vi.mocked(loadPermit).mock.calls[0]?.[7];
    expect(live?.()).toBe(true);
    await hook.render(input(at('approve', { attempt: 1 })));
    expect(live?.()).toBe(false);
    const next = vi.mocked(loadPermit).mock.calls[1]?.[7];
    await hook.leave();
    expect(next?.()).toBe(false);
  });

  it('has Stop and Move home ready wherever the sheet offers them', async () => {
    const hook = await sheet(input(at('halfway')));
    expect(armExits).not.toHaveBeenCalled();
    // A first step that failed offers neither: there is nothing yet to stop.
    await hook.render(input(at('approve'), { screen: 'retry' }));
    expect(armExits).not.toHaveBeenCalled();
    await hook.render(input(at('halfway'), { screen: 'exits' }));
    await hook.act(() => {
      hook.now().onLookAgain();
    });
    await hook.render(input(at('approve')));
    await hook.render(input(at('approve', { approvalIndex: 1 }), { screen: 'retry' }));
    const asked = vi.mocked(armExits).mock.calls;
    expect(asked.map(([userId, wallet, chain]) => [userId, wallet, chain])).toEqual([
      [ASHA, WALLET, page.chain],
      [ASHA, WALLET, page.chain],
      [ASHA, WALLET, page.chain],
    ]);
    const live = asked[2]?.[6];
    expect(live?.()).toBe(true);
    await hook.render(input(at('approve', { approvalIndex: 1 })));
    expect(live?.()).toBe(false);
  });

  it('signs inside the tap: nothing is waited for before the signer is handed over', async () => {
    const hook = await sheet(input(at('approve', { approvalIndex: 1 })));
    hook.now().onApprove();
    const [step, userId, wallet, chain, sign] = vi.mocked(startApprove).mock.calls[0] ?? [];
    expect([step, userId, wallet, chain, sign]).toEqual([
      1,
      ASHA,
      WALLET,
      page.chain,
      page.signAllowance,
    ]);
    hook.now().onStop();
    hook.now().onMoveHome();
    expect(vi.mocked(startExit).mock.calls.map(([kind]) => kind)).toEqual(['stop', 'home']);
    // A payment already signed is followed even as steps change, until the sheet is gone.
    const live = vi.mocked(startApprove).mock.calls[0]?.[8];
    await hook.render(input(at('approve', { approvalIndex: 2 })));
    expect(live?.()).toBe(true);
    await hook.leave();
    expect(live?.()).toBe(false);
  });

  it('keeps the permit in hand when the person confirms a changed one', async () => {
    const hook = await sheet(input(at('again')));
    hook.now().onConfirm();
    expect(dispatch).toHaveBeenCalledWith({ type: 'permit', changes: [] });
  });
});

describe('useAllowanceLanding', () => {
  const READY = 'ready' as unknown as LandingView;
  const landing = (first = WALLET) =>
    runHook((wallet: string) => useAllowanceLanding(ASHA, wallet), first);

  it('shows nothing until the scan has answered, and scans again when asked', async () => {
    const [first, second] = [later<LandingView>(), later<LandingView>()];
    vi.mocked(loadLanding)
      .mockReturnValueOnce(first.promise as never)
      .mockReturnValueOnce(second.promise as never);
    const hook = await landing();
    expect(hook.now()).toBe('hidden');
    await hook.act(() => {
      first.finish(READY);
    });
    expect(hook.now()).toBe(READY);
    await hook.act(() => {
      rescanLanding();
    });
    expect([hook.now(), vi.mocked(loadLanding).mock.calls.length]).toEqual([READY, 2]);
    await hook.act(() => {
      second.finish('quiet');
    });
    expect(hook.now()).toBe('quiet');
  });

  it('never shows one wallet’s allowance to another, or scans something that is no wallet', async () => {
    const slow = later<LandingView>();
    vi.mocked(loadLanding).mockReturnValue(slow.promise as never);
    const hook = await landing();
    const live = vi.mocked(loadLanding).mock.calls[0]?.[3];
    await hook.render(OTHER);
    expect([hook.now(), live?.()]).toEqual(['hidden', false]);
    await hook.act(() => {
      slow.finish(READY);
    });
    expect(hook.now()).toBe(READY);
    vi.mocked(loadLanding).mockClear();
    await hook.render('not a wallet');
    expect([hook.now(), vi.mocked(loadLanding).mock.calls.length]).toEqual(['quiet', 0]);
  });

  it('stops listening for rescans once it is gone', async () => {
    vi.mocked(loadLanding).mockResolvedValue('quiet');
    const hook = await landing();
    await hook.leave();
    rescanLanding();
    expect(loadLanding).toHaveBeenCalledTimes(1);
  });
});

describe('useSwigChanged', () => {
  const opened = { ...initialSetup(ASHA, WALLET), phase: 'intro' } as const;

  it('asks when the sheet opens and when a step fails, never for the card on Home', async () => {
    const pin = vi.fn<() => Promise<PinResult>>();
    vi.mocked(setupPin).mockReturnValue(pin);
    pin.mockResolvedValue({ ok: true } as PinResult);
    const hook = await runHook(useSwigChanged, initialSetup(ASHA, WALLET));
    expect(pin).not.toHaveBeenCalled();
    await hook.render(opened);
    await hook.render({ ...opened, phase: 'who' });
    expect([hook.now(), pin.mock.calls.length]).toEqual([false, 1]);
    pin.mockResolvedValue({ ok: false, problem: 'pin_mismatch' });
    await hook.render({ ...opened, permitFailed: true });
    expect([hook.now(), pin.mock.calls.length]).toEqual([true, 2]);
    expect(setupPin).toHaveBeenLastCalledWith(page.chain);
  });

  it('drops an answer that comes after the next question', async () => {
    const slow = later<PinResult>();
    vi.mocked(setupPin).mockReturnValueOnce(() => slow.promise);
    vi.mocked(setupPin).mockReturnValue(() => Promise.resolve({ ok: true } as PinResult));
    const hook = await runHook(useSwigChanged, opened as SetupState);
    await hook.render({ ...opened, attempt: 1 });
    await hook.act(() => {
      slow.finish({ ok: false, problem: 'pin_mismatch' });
    });
    expect(hook.now()).toBe(false);
  });
});

describe('useAmountFacts', () => {
  const holdings = {
    currency: 'INR',
    tokens: [
      { symbol: 'SOL', amount: '1.5' },
      { symbol: 'USDC', amount: '20' },
    ],
  } as unknown as Holdings;
  const ready = (held = holdings): PortfolioView => ({
    state: 'ready',
    holdings: held,
    updatedAt: 1,
    problem: null,
  });
  /** $200 a SOL, from both places it is read. */
  const SOL_USD = 20_000_000_000n;
  const PRICES = { quote: 90, sol: { price: SOL_USD, conf: 1_000_000n, portfolio: SOL_USD } };

  beforeEach(() => {
    vi.mocked(readFeed).mockResolvedValue(PRICES);
    vi.mocked(fieldShape).mockResolvedValue({ bytes: 700, transactions: 3 });
    vi.mocked(knownRents).mockResolvedValue(5_000_000n);
  });
  const step = (contactKey = '') =>
    runHook((key: string) => useAmountFacts(ASHA, WALLET, key, false), contactKey);

  it('shows no field before the balances, and says there is no price when they never come', async () => {
    const hook = await step();
    expect(hook.now()).toEqual({ fields: null, noPrice: false, base: null });
    page.view = { state: 'failed', problem: 'error' };
    await hook.render('');
    expect(hook.now()).toEqual({ fields: null, noPrice: true, base: null });
    expect(readFeed).not.toHaveBeenCalled();
  });

  it('counts what the wallet holds, and nothing for a token it has none of', async () => {
    page.view = ready();
    const hook = await step();
    expect(hook.now().base).toMatchObject({
      rents: 5_000_000n,
      transactions: 3,
      held: { SOL: 1_500_000_000n, USDC: 20_000_000n, USDT: 0n },
    });
    expect(knownRents).toHaveBeenCalledWith(page.chain, 700);
    const most = hook.now().fields?.map(({ symbol, mostBase }) => [symbol, mostBase]);
    expect(most?.[2]).toEqual(['USDT', 0n]);
    expect(most?.[1]?.[1]).toBeGreaterThan(0n);
    expect(most?.[1]?.[1]).toBeLessThanOrEqual(20_000_000n);
  });

  it('says there is no price when a read it needs came to nothing', async () => {
    page.view = ready();
    for (const read of [readFeed, fieldShape, knownRents]) {
      vi.mocked(read as () => Promise<null>).mockResolvedValueOnce(null);
      const hook = await step();
      expect(hook.now(), read.name).toEqual({ fields: null, noPrice: true, base: null });
    }
  });

  it('works the figures out again for other people, and drops the late answer for the last', async () => {
    page.view = ready();
    const slow = later<{ bytes: number; transactions: number }>();
    vi.mocked(fieldShape).mockReturnValueOnce(slow.promise);
    const hook = await step('');
    expect(hook.now()).toEqual({ fields: null, noPrice: false, base: null });
    await hook.render(OTHER);
    expect(vi.mocked(fieldShape).mock.calls.map(([, key]) => key)).toEqual(['', OTHER]);
    expect(hook.now().base?.transactions).toBe(3);
    await hook.act(() => {
      slow.finish({ bytes: 1, transactions: 99 });
    });
    expect(hook.now().base?.transactions).toBe(3);
  });
});
