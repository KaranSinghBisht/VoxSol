import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runHook } from '@/testing/run-hook';
import { useCurrency } from '../use-currency';

let items: Map<string, string>;
beforeEach(() => {
  items = new Map();
  // Not this machine's clock: an Indian one means rupees, whatever the language.
  const elsewhere = { timeZone: 'America/New_York' } as Intl.ResolvedDateTimeFormatOptions;
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue(elsewhere);
  vi.stubGlobal('navigator', { languages: ['en-US'] });
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => items.set(key, value),
    },
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const card = () => runHook(() => useCurrency(), undefined);
type Card = Awaited<ReturnType<typeof card>>;
const choose = (hook: Card, currency: Parameters<ReturnType<Card['now']>[1]>[0]) =>
  hook.act(() => {
    hook.now()[1](currency);
  });

describe('useCurrency', () => {
  it('starts from the browser’s languages, and from the last choice after one', async () => {
    const first = await card();
    expect(first.now()[0]).toBe('USD');
    await choose(first, 'INR');
    expect(first.now()[0]).toBe('INR');
    expect((await card()).now()[0]).toBe('INR');
  });

  it('ignores a stored value that is no currency it shows', async () => {
    items.set('voxsol.currency', 'BTC');
    expect((await card()).now()[0]).toBe('USD');
  });

  it('still changes, for this page, where the browser gives no storage', async () => {
    vi.stubGlobal('window', { localStorage: null });
    const hook = await card();
    await choose(hook, 'EUR');
    expect(hook.now()[0]).toBe('EUR');
  });
});
