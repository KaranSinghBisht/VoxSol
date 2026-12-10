import {
  estimateSlotTime,
  REACHED_MARGIN_SLOTS,
  type SlotClockInput,
  type TokenView,
  type WindowView,
} from '@voxsol/allowance';
import { describe, expect, it } from 'vitest';
import { limitSentence, STALE_SAMPLE_LAG_SLOTS, type LimitClock } from '../limit-words';
import { addressOf } from './helpers';

/**
 * A limit as a key and values, never a finished sentence. A null risesAt has
 * two meanings and does not read the clock. reached, any_moment and unknown
 * carry no clock time. An estimate carries byMs. SOL carries no rupee figure.
 */

const MINT = addressOf(1);
const NOW = Date.UTC(2026, 11, 7, 10, 0, 0);
const CURRENT = 478_200_000n;

function window(overrides: Partial<WindowView> = {}): WindowView {
  return {
    rule: 'fixed',
    windowSlots: 100n,
    limit: 1000n,
    spent: 0n,
    available: 1000n,
    windowStart: 0n,
    refillsAt: null,
    ...overrides,
  };
}

/** The total binds before a window that would still refill. */
function totalBindsView(): TokenView {
  return {
    mint: MINT,
    window: window({ available: 1000n, refillsAt: 200n }),
    total: 500n,
    leftNow: 500n,
    risesAt: null,
  };
}

/** The window already holds its whole cap, and no total sits below it. */
function windowFullView(): TokenView {
  return {
    mint: MINT,
    window: window({ available: 1000n, refillsAt: null }),
    total: null,
    leftNow: 1000n,
    risesAt: null,
  };
}

/** The window is full, but the total is what is left, so nothing rises. */
function fullWindowTotalBinds(): TokenView {
  return {
    mint: MINT,
    window: window({ available: 1000n, refillsAt: null }),
    total: 400n,
    leftNow: 400n,
    risesAt: null,
  };
}

/** No recurring window, only a total. */
function totalOnlyView(): TokenView {
  return { mint: MINT, window: null, total: 500n, leftNow: 500n, risesAt: null };
}

function refillingView(risesAt: bigint): TokenView {
  return {
    mint: MINT,
    window: window({ available: 500n, refillsAt: risesAt }),
    total: null,
    leftNow: 500n,
    risesAt,
  };
}

function measuredSamples(newest: bigint = CURRENT): LimitClock['samples'] {
  return Array.from({ length: 30 }, (_unused, index) => ({
    slot: newest - BigInt(index) * 280n,
    numSlots: 280n,
    samplePeriodSecs: 60n,
  }));
}

function clock(change: Partial<LimitClock> = {}): LimitClock {
  return {
    currentSlot: CURRENT,
    currentSlotAtMs: NOW,
    samples: measuredSamples(),
    samplesAtMs: NOW,
    nowMs: NOW,
    ...change,
  };
}

/** A clock whose every field throws. A null risesAt must not touch it. */
function closedClock(): LimitClock {
  return new Proxy({} as LimitClock, {
    get(): never {
      throw new Error('clock read');
    },
  });
}

function asInput(value: LimitClock, targetSlot: bigint): SlotClockInput {
  return {
    targetSlot,
    currentSlot: value.currentSlot,
    currentSlotAtMs: value.currentSlotAtMs,
    samplesAtMs: value.samplesAtMs,
    nowMs: value.nowMs,
    samples: value.samples.map((sample) => ({
      slots: Number(sample.numSlots),
      seconds: Number(sample.samplePeriodSecs),
    })),
  };
}

describe('limitSentence: a null risesAt', () => {
  it('selects no_refill when the total binds before the window refills', () => {
    expect(limitSentence(totalBindsView(), 'USDC', closedClock())).toEqual({
      key: 'Allowance.limit.no_refill',
      amount: { symbol: 'USDC', baseUnits: 500n, decimals: 6 },
    });
  });

  it('selects window_full when the window is already full', () => {
    expect(limitSentence(windowFullView(), 'USDC', closedClock())).toEqual({
      key: 'Allowance.limit.window_full',
      amount: { symbol: 'USDC', baseUnits: 1000n, decimals: 6 },
    });
  });

  it('selects no_refill when the window is full but the total is lower', () => {
    expect(limitSentence(fullWindowTotalBinds(), 'USDT', closedClock())).toEqual({
      key: 'Allowance.limit.no_refill',
      amount: { symbol: 'USDT', baseUnits: 400n, decimals: 6 },
    });
  });

  it('selects no_refill when there is no window at all', () => {
    expect(limitSentence(totalOnlyView(), 'USDT', closedClock())).toMatchObject({
      key: 'Allowance.limit.no_refill',
    });
  });

  it('selects window_full when the total equals what a full window holds', () => {
    const view: TokenView = {
      mint: MINT,
      window: window({ available: 1000n, refillsAt: null }),
      total: 1000n,
      leftNow: 1000n,
      risesAt: null,
    };
    expect(limitSentence(view, 'USDC', closedClock())).toEqual({
      key: 'Allowance.limit.window_full',
      amount: { symbol: 'USDC', baseUnits: 1000n, decimals: 6 },
    });
  });

  it('selects no_refill when the total equals a window that still refills', () => {
    const view: TokenView = {
      mint: MINT,
      window: window({ available: 500n, refillsAt: 200n }),
      total: 500n,
      leftNow: 500n,
      risesAt: null,
    };
    expect(limitSentence(view, 'USDC', closedClock())).toEqual({
      key: 'Allowance.limit.no_refill',
      amount: { symbol: 'USDC', baseUnits: 500n, decimals: 6 },
    });
  });
});

describe('limitSentence: the slot time kinds', () => {
  it('maps reached, any_moment and unknown to keys that carry no clock time', () => {
    const reached = limitSentence(
      refillingView(CURRENT),
      'USDC',
      clock({ currentSlot: CURRENT + REACHED_MARGIN_SLOTS }),
    );
    const anyMoment = limitSentence(
      refillingView(CURRENT),
      'USDC',
      clock({ currentSlot: CURRENT }),
    );
    const unknown = limitSentence(refillingView(CURRENT + 2_000n), 'USDC', clock({ samples: [] }));
    expect(reached).toEqual({
      key: 'Allowance.limit.reached',
      amount: { symbol: 'USDC', baseUnits: 500n, decimals: 6 },
    });
    expect(anyMoment).toEqual({
      key: 'Allowance.limit.any_moment',
      amount: { symbol: 'USDC', baseUnits: 500n, decimals: 6 },
    });
    expect(unknown).toEqual({
      key: 'Allowance.limit.unknown',
      amount: { symbol: 'USDC', baseUnits: 500n, decimals: 6 },
      reason: 'too_few_samples',
    });
    expect(reached).not.toHaveProperty('time');
    expect(anyMoment).not.toHaveProperty('time');
    expect(unknown).not.toHaveProperty('time');
    expect(reached).not.toHaveProperty('byMs');
    expect(anyMoment).not.toHaveProperty('byMs');
    expect(unknown).not.toHaveProperty('byMs');
  });

  it('carries byMs only for an estimate, from the mapped samples', () => {
    const value = clock();
    const target = CURRENT + 2_000n;
    const time = estimateSlotTime(asInput(value, target));
    if (time.kind !== 'estimate') throw new Error('expected an estimate');
    expect(limitSentence(refillingView(target), 'SOL', value)).toEqual({
      key: 'Allowance.limit.estimate',
      amount: { symbol: 'SOL', baseUnits: 500n, decimals: 9 },
      time: { aroundMs: time.aroundMs, byMs: time.byMs, stepMs: time.stepMs },
    });
  });
});

describe('limitSentence: the amount', () => {
  it('carries the token amount and no rupee figure for SOL', () => {
    const sentence = limitSentence(refillingView(CURRENT + 2_000n), 'SOL', clock());
    expect(sentence).not.toHaveProperty('paise');
    expect(sentence).not.toHaveProperty('rupees');
    const text = JSON.stringify(sentence, (_key, value: unknown) =>
      typeof value === 'bigint' ? value.toString() : value,
    );
    expect(text).not.toMatch(/rupee|paise|₹/i);
    expect(sentence.amount).toEqual({ symbol: 'SOL', baseUnits: 500n, decimals: 9 });
  });

  it('takes decimals from the token registry for each symbol', () => {
    const value = clock();
    const view = refillingView(CURRENT + 2_000n);
    expect(limitSentence(view, 'USDC', value).amount.decimals).toBe(6);
    expect(limitSentence(view, 'USDT', value).amount.decimals).toBe(6);
  });
});

describe('limitSentence: sample slots', () => {
  const amount = { symbol: 'USDC' as const, baseUnits: 500n, decimals: 6 };

  it('is unknown, with no time, when a sample slot repeats', () => {
    const samples = measuredSamples().map((sample, index, all) => {
      const earlier = all[2];
      return index === 3 && earlier !== undefined ? { ...sample, slot: earlier.slot } : sample;
    });
    const sentence = limitSentence(refillingView(CURRENT + 2_000n), 'USDC', clock({ samples }));
    expect(sentence).toEqual({
      key: 'Allowance.limit.unknown',
      amount,
      reason: 'bad_samples',
    });
    expect(sentence).not.toHaveProperty('time');
  });

  it('is unknown, with no time, when sample slots do not step backward', () => {
    const samples = Array.from({ length: 30 }, (_unused, index) => ({
      slot: CURRENT + BigInt(index),
      numSlots: 280n,
      samplePeriodSecs: 60n,
    }));
    const sentence = limitSentence(refillingView(CURRENT + 2_000n), 'USDC', clock({ samples }));
    expect(sentence).toEqual({
      key: 'Allowance.limit.unknown',
      amount,
      reason: 'bad_samples',
    });
    expect(sentence).not.toHaveProperty('time');
  });

  it('is unknown, with no time, when the newest sample is too far behind', () => {
    const samples = measuredSamples(CURRENT - (STALE_SAMPLE_LAG_SLOTS + 1n));
    const sentence = limitSentence(refillingView(CURRENT + 2_000n), 'USDC', clock({ samples }));
    expect(sentence).toEqual({
      key: 'Allowance.limit.unknown',
      amount,
      reason: 'stale_samples',
    });
    expect(sentence).not.toHaveProperty('time');
  });

  it('still estimates when the newest sample lags by exactly the allowed gap', () => {
    const samples = measuredSamples(CURRENT - STALE_SAMPLE_LAG_SLOTS);
    const sentence = limitSentence(refillingView(CURRENT + 2_000n), 'USDC', clock({ samples }));
    expect(sentence.key).toBe('Allowance.limit.estimate');
    expect(sentence).not.toMatchObject({ reason: 'stale_samples' });
  });

  it('is unknown, with no time, when the sample timestamps are older than an hour', () => {
    const sentence = limitSentence(
      refillingView(CURRENT + 2_000n),
      'USDC',
      clock({ samplesAtMs: NOW - 60 * 60 * 1000 - 1 }),
    );
    expect(sentence).toEqual({
      key: 'Allowance.limit.unknown',
      amount,
      reason: 'stale_samples',
    });
    expect(sentence).not.toHaveProperty('time');
  });
});
