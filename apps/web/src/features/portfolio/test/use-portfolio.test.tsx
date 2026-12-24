import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionReportsProvider, useSessionReports } from '@/features/auth/session-reports';
import { fakeServer, type Asked } from '@/testing/fake-server';
import { runHook } from '@/testing/run-hook';
import type { CurrencyCode } from '../currencies';
import { usePortfolio } from '../use-portfolio';

vi.mock('@privy-io/react-auth', () => ({ getAccessToken: () => Promise.resolve('session-token') }));

const ASHA = 'did:privy:asha';
const NOW = Date.parse('2026-12-24T10:00:00.000Z');
let asked: Asked[];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: NOW });
  asked = fakeServer();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function worth(currency: CurrencyCode, total: number, asOf = '2026-12-24T09:59:40.000Z') {
  return {
    currency,
    total,
    asOf,
    fxDate: '2026-12-24',
    change24hPct: null,
    partial: false,
    pricesUnavailable: false,
    tokens: [{ symbol: 'SOL', amount: '1.5', price: 10, value: 15, change24hPct: null }],
    allowance: { state: 'none' },
  };
}

function home(currency: CurrencyCode = 'INR') {
  return runHook(
    (shown: CurrencyCode) => ({
      ...usePortfolio(ASHA, 'wallet', shown),
      refused: useSessionReports().refusedUserId,
    }),
    currency,
    (screen) => <SessionReportsProvider userId={ASHA}>{screen}</SessionReportsProvider>,
  );
}

describe('usePortfolio', () => {
  it('asks once for the currency on screen, and says when the balances were read', async () => {
    const hook = await home();
    await hook.render('INR');
    expect(asked).toHaveLength(1);
    expect(asked[0]?.path).toContain('/api/portfolio?currency=INR');
    expect(asked[0]?.authorization).toBe('Bearer session-token');
    expect(hook.now().view).toEqual({ state: 'loading' });
    await hook.act(() => asked[0]?.answer(200, worth('INR', 900)));
    expect(hook.now().view).toMatchObject({
      state: 'ready',
      holdings: { total: 900 },
      updatedAt: NOW - 20_000,
    });
  });

  it('never claims balances newer than now, whatever the server’s clock says', async () => {
    const hook = await home();
    await hook.act(() => asked[0]?.answer(200, worth('INR', 900, '2026-12-24T10:05:00.000Z')));
    expect(hook.now().view).toMatchObject({ updatedAt: NOW });
    const silent = { ...worth('INR', 901), asOf: undefined };
    await hook.act(() => {
      hook.now().refresh();
    });
    await hook.act(() => asked[1]?.answer(200, silent));
    expect(hook.now().view).toMatchObject({ holdings: { total: 901 }, updatedAt: NOW });
  });

  it('keeps the balances on screen while it refreshes, and after a refresh fails', async () => {
    const hook = await home();
    await hook.act(() => asked[0]?.answer(200, worth('INR', 900)));
    await hook.act(() => {
      hook.now().refresh();
    });
    expect(hook.now().view).toMatchObject({ state: 'refreshing', holdings: { total: 900 } });
    await hook.act(() => asked[1]?.fail());
    expect(hook.now().view).toMatchObject({
      state: 'ready',
      holdings: { total: 900 },
      problem: 'error',
    });
  });

  it('shows no broken page for a body that is not holdings in that currency', async () => {
    const hook = await home();
    await hook.act(() => asked[0]?.answer(200, worth('USD', 9)));
    expect(hook.now().view).toEqual({ state: 'failed', problem: 'error' });
  });

  it('drops an answer for a currency the person has left, there and back included', async () => {
    const hook = await home();
    await hook.render('USD');
    await hook.render('INR');
    expect(asked.map((each) => each.dropped())).toEqual([true, true, false]);
    await hook.act(() => asked[1]?.answer(200, worth('USD', 9)));
    await hook.act(() => asked[0]?.answer(200, worth('INR', 1)));
    expect(hook.now().view).toEqual({ state: 'loading' });
    await hook.act(() => asked[2]?.answer(200, worth('INR', 900)));
    expect(hook.now().view).toMatchObject({ state: 'ready', holdings: { total: 900 } });
  });

  it('reports a refused session, and asks again by itself once when told when', async () => {
    const hook = await home();
    await hook.act(() => asked[0]?.answer(429, {}, { 'Retry-After': '5' }));
    expect(hook.now().view).toEqual({ state: 'failed', problem: 'slow-down' });
    await hook.act(() => vi.advanceTimersByTime(5_000));
    expect([hook.now().view.state, asked.length]).toEqual(['retrying', 2]);
    await hook.act(() => asked[1]?.answer(401, {}));
    expect(hook.now()).toMatchObject({ view: { state: 'signed-out' }, refused: ASHA });
  });

  it('drops the request on its way when the page is left', async () => {
    const hook = await home();
    await hook.leave();
    expect(asked[0]?.dropped()).toBe(true);
  });
});
