// A reset slot as clock time. Pure: the slot, the samples, their read times
// and "now" are all passed in, so nothing depends on the machine's clock.

import { describe, expect, it } from 'vitest';

import {
  estimateSlotTime,
  REACHED_MARGIN_SLOTS,
  type SlotClockInput,
  type SlotSample,
  type SlotTime,
} from '../src';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NOW = Date.UTC(2026, 11, 7, 10, 0, 0);
const CURRENT = 478_200_000n;

/** 30 one-minute samples between 208 and 218 ms a slot, as measured on 7 Dec 2026. */
function measured(): SlotSample[] {
  return Array.from({ length: 30 }, (_, i) => {
    const ms = 208 + (i % 11);
    return { slots: Math.round(60_000 / ms), seconds: 60 };
  });
}

function input(change: Partial<SlotClockInput> = {}): SlotClockInput {
  return {
    targetSlot: CURRENT + 400_000n,
    currentSlot: CURRENT,
    currentSlotAtMs: NOW,
    samples: measured(),
    samplesAtMs: NOW,
    nowMs: NOW,
    ...change,
  };
}

function estimate(t: SlotTime): Extract<SlotTime, { kind: 'estimate' }> {
  if (t.kind !== 'estimate') {
    expect.fail(`no estimate: ${JSON.stringify(t)}`);
  }
  return t;
}

describe('estimateSlotTime', () => {
  it('puts a window 400,000 slots away about 23.7 hours out, to the hour, by the next hour', () => {
    const t = estimate(estimateSlotTime(input()));
    expect(t.stepMs).toBe(HOUR);
    expect(t.aroundMs % HOUR).toBe(0);
    expect(t.byMs % HOUR).toBe(0);
    expect((t.aroundMs - NOW) / HOUR).toBe(24);
    expect(t.byMs).toBeGreaterThan(t.aroundMs);
  });

  it('gives only rounded times, finer as the reset comes closer', () => {
    const near = estimate(estimateSlotTime(input({ targetSlot: CURRENT + 2_000n })));
    expect([near.stepMs, near.aroundMs % MINUTE, near.byMs % MINUTE]).toEqual([MINUTE, 0, 0]);
    const hour = estimate(estimateSlotTime(input({ targetSlot: CURRENT + 12_000n })));
    expect([hour.stepMs, hour.aroundMs % (5 * MINUTE)]).toEqual([5 * MINUTE, 0]);
  });

  it('adds a drift allowance of 1% on top of the samples’ spread', () => {
    const calm = Array.from({ length: 30 }, () => ({ slots: 280, seconds: 60 }));
    // 250,000 slots at 214.3 ms: 14.9 hours, 1% of it is about 9 minutes, so 15-minute steps.
    const t = estimate(estimateSlotTime(input({ samples: calm, targetSlot: CURRENT + 250_000n })));
    expect(t.stepMs).toBe(15 * MINUTE);
  });

  it('counts from when the slot was read, not from now', () => {
    expect(estimateSlotTime(input({ nowMs: NOW + MINUTE }))).toEqual(estimateSlotTime(input()));
  });

  it('says reached only once the chain is past the target by the margin', () => {
    const at = (currentSlot: bigint) =>
      estimateSlotTime(input({ targetSlot: CURRENT, currentSlot }));
    expect(at(CURRENT)).toEqual({ kind: 'any_moment' });
    expect(at(CURRENT + REACHED_MARGIN_SLOTS - 1n)).toEqual({ kind: 'any_moment' });
    expect(at(CURRENT + REACHED_MARGIN_SLOTS)).toEqual({ kind: 'reached' });
    // By the estimate the target has passed; the chain has not shown it: not reached.
    const ranOut = input({ targetSlot: CURRENT + 100n, nowMs: NOW + 90_000 });
    expect(estimateSlotTime(ranOut)).toEqual({ kind: 'any_moment' });
  });

  it('gives no time when it cannot be honest', () => {
    const halted = measured().map((s, i) => (i === 3 ? { slots: 10, seconds: 60 } : s));
    const shaky = measured().map((s, i) => (i % 2 === 0 ? { slots: 220, seconds: 60 } : s));
    const wide = measured().map((s, i) => (i % 2 === 0 ? { slots: 250, seconds: 60 } : s));
    const cases: [Partial<SlotClockInput>, string][] = [
      [{ samples: measured().slice(0, 9) }, 'too_few_samples'],
      [{ samples: [...measured(), { slots: 0, seconds: 60 }] }, 'bad_samples'],
      [{ samples: [...measured(), { slots: Number.NaN, seconds: 60 }] }, 'bad_samples'],
      [{ samples: halted }, 'implausible_slot_time'],
      [{ samples: shaky }, 'unstable_slot_time'],
      [{ samples: wide }, 'too_uncertain'],
      [{ nowMs: NOW + 3 * MINUTE }, 'stale_slot'],
      [{ samplesAtMs: NOW - 61 * MINUTE }, 'stale_samples'],
      [{ nowMs: NOW - 1 }, 'clock_behind'],
      // About 37 hours at 213 ms: further than any time is given.
      [{ targetSlot: CURRENT + 625_000n }, 'too_far'],
      [{ targetSlot: CURRENT + 10_000_000n }, 'too_far'],
    ];
    for (const [change, reason] of cases) {
      expect(estimateSlotTime(input(change)), reason).toEqual({ kind: 'unknown', reason });
    }
  });
});
