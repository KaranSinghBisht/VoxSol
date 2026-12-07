// A reset slot as clock time. Pure: the slot, the samples, their read times
// and "now" are all passed in, so nothing depends on the machine's clock.

import { describe, expect, it } from 'vitest';

import { estimateSlotTime, type SlotClockInput, type SlotSample } from '../src';

const MINUTE = 60_000;
const NOW = Date.UTC(2026, 11, 7, 10, 0, 0);

/** 30 one-minute samples between 208 and 218 ms a slot, as measured on 7 Dec 2026. */
function measured(): SlotSample[] {
  return Array.from({ length: 30 }, (_, i) => {
    const ms = 208 + (i % 11);
    return { slots: Math.round(60_000 / ms), seconds: 60 };
  });
}

function input(change: Partial<SlotClockInput> = {}): SlotClockInput {
  return {
    targetSlot: 478_600_000n,
    currentSlot: 478_200_000n,
    currentSlotAtMs: NOW,
    samples: measured(),
    samplesAtMs: NOW,
    nowMs: NOW,
    ...change,
  };
}

describe('estimateSlotTime', () => {
  it('puts a window 400,000 slots away about 23.7 hours out, within about half an hour', () => {
    const t = estimateSlotTime(input());
    if (t.kind !== 'estimate') {
      expect.fail(`no estimate: ${JSON.stringify(t)}`);
    }
    const hours = (t.atMs - NOW) / 3_600_000;
    expect(hours).toBeGreaterThan(23.5);
    expect(hours).toBeLessThan(23.9);
    const halfMinutes = (t.latestMs - t.atMs) / MINUTE;
    expect(halfMinutes).toBeGreaterThan(30);
    expect(halfMinutes).toBeLessThan(40);
    expect(t.roundToMs).toBe(60 * MINUTE);
    expect(t.earliestMs).toBeLessThan(t.atMs);
  });

  it('narrows as the reset comes closer', () => {
    const near = estimateSlotTime(input({ targetSlot: 478_200_000n + 2_000n }));
    expect(near).toMatchObject({ kind: 'estimate', roundToMs: MINUTE });
    const hour = estimateSlotTime(input({ targetSlot: 478_200_000n + 17_000n }));
    expect(hour).toMatchObject({ kind: 'estimate', roundToMs: 5 * MINUTE });
  });

  it('keeps a margin of at least 1% even when every sample agrees', () => {
    const calm = Array.from({ length: 30 }, () => ({ slots: 280, seconds: 60 }));
    const t = estimateSlotTime(input({ samples: calm, targetSlot: 478_200_000n + 100_000n }));
    if (t.kind !== 'estimate') {
      expect.fail('no estimate');
    }
    expect(t.latestMs - t.atMs).toBeCloseTo((t.atMs - NOW) / 100, 0);
  });

  it('counts the time since the slot was read', () => {
    const later = estimateSlotTime(input({ nowMs: NOW + MINUTE }));
    const now = estimateSlotTime(input());
    expect(later).toEqual(now);
  });

  it('says reached once the latest it could be has passed, or the slot is behind', () => {
    expect(estimateSlotTime(input({ targetSlot: 478_200_000n }))).toEqual({ kind: 'reached' });
    const soon = input({ targetSlot: 478_200_000n + 100n, nowMs: NOW + 30_000 });
    expect(estimateSlotTime(soon)).toEqual({ kind: 'reached' });
  });

  it('shows no time when it cannot be honest', () => {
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
      [{ targetSlot: 478_200_000n + 10_000_001n }, 'too_far'],
    ];
    for (const [change, reason] of cases) {
      expect(estimateSlotTime(input(change)), reason).toEqual({ kind: 'unknown', reason });
    }
  });
});
