import { describe, expect, it } from 'vitest';
import {
  ok,
  SIGNED_OUT,
  tooManyRequests,
  unavailable,
  type ApiOutcome,
} from '@/features/auth/api-outcome';
import type { Holdings } from '../holdings';
import {
  currentOutcome,
  NO_ANSWERS,
  portfolioView,
  recordAnswer,
  requestKey,
  type PortfolioMemory,
} from '../portfolio-view';

const WALLET = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
const INR = requestKey(WALLET, 'INR');
const EUR = requestKey(WALLET, 'EUR');

function holdings(total: number): Holdings {
  return {
    currency: 'INR',
    fxDate: '2026-12-02',
    total,
    change24hPct: null,
    partial: false,
    pricesUnavailable: false,
    tokens: [],
    allowance: { state: 'none' },
  };
}

/** The memory after these answers, in order: [key, attempt, outcome, arrival time]. */
function after(...answers: [string, number, ApiOutcome<Holdings>, number][]): PortfolioMemory {
  return answers.reduce(
    (memory, [key, attempt, outcome, at]) => recordAnswer(memory, { key, attempt, outcome, at }),
    NO_ANSWERS,
  );
}

describe('portfolioView: a failed refresh', () => {
  it('keeps the last holdings and their time, with the failure beside them', () => {
    const memory = after([INR, 0, ok(holdings(100)), 1_000], [INR, 1, unavailable(30), 9_000]);
    expect(portfolioView(memory, INR, 1)).toEqual({
      state: 'ready',
      holdings: holdings(100),
      updatedAt: 1_000,
      problem: 'error',
    });
  });

  it('asks to wait a moment after a 429, still showing the holdings', () => {
    const memory = after([INR, 0, ok(holdings(100)), 1_000], [INR, 1, tooManyRequests(2), 2_000]);
    expect(portfolioView(memory, INR, 1)).toMatchObject({ state: 'ready', problem: 'slow-down' });
  });

  it('keeps the holdings on screen while the next try runs', () => {
    const memory = after([INR, 0, ok(holdings(100)), 1_000], [INR, 1, unavailable(), 2_000]);
    expect(portfolioView(memory, INR, 2)).toEqual({
      state: 'refreshing',
      holdings: holdings(100),
      updatedAt: 1_000,
      problem: null,
    });
  });

  it('shows the new holdings, and no failure, once a refresh succeeds', () => {
    const memory = after(
      [INR, 0, ok(holdings(100)), 1_000],
      [INR, 1, unavailable(), 2_000],
      [INR, 2, ok(holdings(120)), 3_000],
    );
    expect(portfolioView(memory, INR, 2)).toEqual({
      state: 'ready',
      holdings: holdings(120),
      updatedAt: 3_000,
      problem: null,
    });
  });
});

describe('portfolioView: without holdings', () => {
  it('is loading before any answer', () => {
    expect(portfolioView(NO_ANSWERS, INR, 0)).toEqual({ state: 'loading' });
  });

  it('is failed after a first load fails, and retrying while it is asked again', () => {
    const memory = after([INR, 0, unavailable(), 1_000]);
    expect(portfolioView(memory, INR, 0)).toEqual({ state: 'failed', problem: 'error' });
    expect(portfolioView(memory, INR, 1)).toEqual({ state: 'retrying', problem: 'error' });
  });

  it('asks to wait a moment when a first load gets a 429', () => {
    const memory = after([INR, 0, tooManyRequests(2), 1_000]);
    expect(portfolioView(memory, INR, 0)).toEqual({ state: 'failed', problem: 'slow-down' });
  });

  it('never shows holdings in another currency', () => {
    const memory = after([INR, 0, ok(holdings(100)), 1_000]);
    expect(portfolioView(memory, EUR, 0)).toEqual({ state: 'loading' });
  });

  it('shows the earlier holdings again on a switch back, while the new answer comes', () => {
    const memory = after([INR, 0, ok(holdings(100)), 1_000], [EUR, 0, unavailable(), 2_000]);
    expect(portfolioView(memory, EUR, 0)).toEqual({ state: 'failed', problem: 'error' });
    expect(portfolioView(memory, INR, 0)).toMatchObject({ state: 'refreshing', updatedAt: 1_000 });
  });

  it('is signed out when the server refuses the session', () => {
    const memory = after([INR, 0, ok(holdings(100)), 1_000], [INR, 1, SIGNED_OUT, 2_000]);
    expect(portfolioView(memory, INR, 1)).toEqual({ state: 'signed-out' });
  });
});

describe('currentOutcome', () => {
  it('is the answer to the request on screen, or null while it runs', () => {
    const memory = after([INR, 0, unavailable(30), 1_000]);
    expect(currentOutcome(memory, INR, 0)).toEqual(unavailable(30));
    expect(currentOutcome(memory, INR, 1)).toBeNull();
    expect(currentOutcome(memory, EUR, 0)).toBeNull();
  });
});
