import type { Address } from '@solana/kit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { publishPortfolio } from '@/features/portfolio/loaded-holdings';
import { runHook } from '@/testing/run-hook';
import type { LiveExitInput } from '../exit/exit-live';
import { useExitScreen } from '../exit/use-exit';

const page = vi.hoisted(() => ({
  chain: { name: 'this browser’s chain' },
  locale: 'en',
  signs: 'first',
  signed: [] as string[],
}));
vi.mock('next-intl', () => ({ useLocale: () => page.locale }));
vi.mock('@/features/chain/chain-provider', () => ({ useBrowserChain: () => page.chain }));
vi.mock('@/features/signing/use-signer', () => ({
  // A new signer on every render, as the real one is.
  useSigner: () => {
    const { signs } = page;
    return {
      signAllowance: () => {
        page.signed.push(signs);
        return Promise.resolve({ ok: false, failure: 'cancelled' });
      },
    };
  },
}));

/** Stands in for the exit machine: what it was asked, and a screen the test sets. */
interface FakeMachine {
  readonly input: LiveExitInput;
  readonly told: string[];
  screenNow: string;
  tell: () => void;
}
const machines = vi.hoisted(() => [] as unknown[]) as FakeMachine[];
vi.mock('../exit/exit-live', () => ({ liveExitDeps: (input: LiveExitInput) => input }));
vi.mock('../exit/exit-state', () => ({
  createExitMachine: (input: LiveExitInput) => {
    const listeners = new Set<() => void>();
    const made: FakeMachine = {
      input,
      told: [],
      screenNow: 'made',
      tell: () => {
        for (const hear of listeners) hear();
      },
    };
    machines.push(made);
    return {
      screen: () => ({ kind: made.screenNow }),
      subscribe: (hear: () => void) => {
        listeners.add(hear);
        return () => listeners.delete(hear);
      },
      start: () => made.told.push('start'),
      forget: () => made.told.push('forget'),
      focus: () => made.told.push('focus'),
    };
  },
}));

const ASHA = 'did:privy:asha';
const WALLET = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
const OTHER = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
const BLANK = { kind: 'blank', retryOnFocus: false };

beforeEach(() => {
  machines.length = 0;
  Object.assign(page, { locale: 'en', signs: 'first', signed: [] });
  vi.stubGlobal('window', new EventTarget());
});
afterEach(() => {
  vi.unstubAllGlobals();
});
const section = (first = WALLET) => runHook((wallet: string) => useExitScreen(ASHA, wallet), first);
const machineAt = (index: number): FakeMachine => {
  const machine = machines[index];
  if (machine === undefined) throw new Error('no such machine');
  return machine;
};

describe('useExitScreen', () => {
  it('starts one machine for the wallet, and keeps it however often the page redraws', async () => {
    const hook = await section();
    await hook.render(WALLET);
    page.locale = 'hi';
    await hook.render(WALLET);
    expect(machines).toHaveLength(1);
    const { input, told } = machineAt(0);
    expect(told).toEqual(['start']);
    expect([input.userId, input.wallet, input.chain]).toEqual([ASHA, WALLET, page.chain]);
  });

  it('signs with the signer there is at the tap, and speaks the page’s language', async () => {
    const hook = await section();
    const { input } = machineAt(0);
    expect(input.language()).toBe('en');
    page.signs = 'second';
    page.locale = 'hi';
    await hook.render(WALLET);
    await input.sign({} as never, () => Promise.resolve(null));
    expect([page.signed, input.language()]).toEqual([['second'], 'hi']);
  });

  it('draws the machine’s screen, again whenever it, the prices or the language change', async () => {
    const hook = await section();
    const machine = machineAt(0);
    const becomes = async (screen: string, happen: () => unknown) => {
      machine.screenNow = screen;
      await hook.act(happen);
      expect(hook.now().screen).toEqual({ kind: screen });
    };
    expect(hook.now().screen).toEqual({ kind: 'made' });
    await becomes('told', () => {
      machine.tell();
    });
    await becomes('priced', () => {
      publishPortfolio({
        status: 'ready',
        currency: 'INR',
        pricesUnavailable: false,
        tokens: [],
        allowance: [],
      });
    });
    machine.screenNow = 'hindi';
    page.locale = 'hi';
    await hook.render(WALLET);
    expect(hook.now().screen).toEqual({ kind: 'hindi' });
  });

  it('looks again when the window is back in front, until it is left', async () => {
    const hook = await section();
    window.dispatchEvent(new Event('focus'));
    expect(machineAt(0).told).toEqual(['start', 'focus']);
    await hook.leave();
    window.dispatchEvent(new Event('focus'));
    expect(machineAt(0).told).toEqual(['start', 'focus', 'forget']);
  });

  it('forgets a permit, and can sign nothing more, once the wallet has changed or gone', async () => {
    const hook = await section();
    await hook.render(OTHER);
    expect(machineAt(0).told).toEqual(['start', 'forget']);
    expect([machineAt(1).told, machineAt(1).input.wallet]).toEqual([['start'], OTHER as Address]);
    await hook.leave();
    const refused = await machineAt(1).input.sign({} as never, () => Promise.resolve(null));
    expect([refused, page.signed]).toEqual([{ ok: false, failure: 'wallet_unavailable' }, []]);
  });

  it('is blank, with no machine at all, for something that is no wallet', async () => {
    const hook = await section('not a wallet');
    expect([hook.now(), machines.length]).toEqual([{ machine: null, screen: BLANK }, 0]);
  });
});
