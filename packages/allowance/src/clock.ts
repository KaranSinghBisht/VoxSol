// "₹500 left until about 3:40 pm tomorrow": a reset slot as clock time, with
// an honest margin. Swig's windows are counted in slots, and a slot is not a
// fixed length of time (about 213 ms on mainnet on 7 Dec 2026, between 208
// and 218 ms over 30 one-minute samples), so a window ending 400,000 slots
// from now ends somewhere in a band of about an hour and a half. Nothing here
// reads a network or a clock: the caller passes the slot it read and when,
// the performance samples it read (getRecentPerformanceSamples) and when,
// and the time now.
//
// How the estimate degrades, and when to show no time at all:
// - The margin grows with the distance: half the slot-time spread in the
//   samples, plus a drift allowance of 1% of the mean (how slot time drifts
//   over a day was never measured; a half hour of samples says little about
//   the next day), times the slots still to go.
// - Times are only ever given rounded to the margin (1, 5, 15, 30 or 60
//   minutes): never a minute the estimate cannot stand behind.
// - No time is given (kind 'unknown') when there are too few samples, a
//   sample is nonsense, the slot time is outside what a working chain does
//   (a halted or struggling cluster), the samples disagree by more than a
//   quarter, the slot or samples are stale, the clock runs behind the reads,
//   the reset is more than 36 hours away, or the band is wider than two
//   hours. Say "later" or "when the limit resets" instead.
// - 'reached' only from the chain: the slot read is at least 32 slots past
//   the target (about 7 seconds, past a fork the read might have come from).
//   An estimate that has run out before then is 'any_moment', never 'reached'.

export interface SlotSample {
  /** Slots produced in the sample (numSlots). */
  readonly slots: number;
  /** The sample's length in seconds (samplePeriodSecs, 60 on mainnet). */
  readonly seconds: number;
}

export interface SlotClockInput {
  readonly targetSlot: bigint;
  /** The slot the caller's RPC reported, and when it was read (ms since the epoch). */
  readonly currentSlot: bigint;
  readonly currentSlotAtMs: number;
  readonly samples: readonly SlotSample[];
  /** When the samples were read. */
  readonly samplesAtMs: number;
  /** Now, from the caller's clock. */
  readonly nowMs: number;
}

export const SLOT_TIME_UNKNOWN = [
  'too_few_samples',
  'bad_samples',
  'implausible_slot_time',
  'unstable_slot_time',
  'stale_slot',
  'stale_samples',
  'clock_behind',
  'too_far',
  'too_uncertain',
] as const;

export type SlotTimeUnknown = (typeof SLOT_TIME_UNKNOWN)[number];

export type SlotTime =
  /** The chain is past the target by the margin: the limit has reset (at the next spend). */
  | { readonly kind: 'reached' }
  /** The estimate has run out but the chain has not yet shown the target passed. */
  | { readonly kind: 'any_moment' }
  | {
      readonly kind: 'estimate';
      /** The middle of the band, rounded to the nearest step. */
      readonly aroundMs: number;
      /** The latest it should be, rounded up to the step: "by 4 pm". */
      readonly byMs: number;
      /** The step both are rounded to: the band's half-width rounded up to 1, 5, 15, 30 or 60 minutes. */
      readonly stepMs: number;
    }
  | { readonly kind: 'unknown'; readonly reason: SlotTimeUnknown };

const MINUTE = 60_000;
/** Fewer samples than this (minutes, on mainnet) say too little. */
const MIN_SAMPLES = 10;
/** A working cluster: slots between 100 ms and 800 ms (twice the 400 ms target). */
const MIN_MS_PER_SLOT = 100;
const MAX_MS_PER_SLOT = 800;
/** Samples that differ by more than a quarter of the mean describe a chain in trouble. */
const MAX_RELATIVE_SPREAD = 0.25;
/** Drift allowance per slot, relative to the mean, on top of the samples' spread. */
const DRIFT = 0.01;
const MAX_SLOT_AGE_MS = 2 * MINUTE;
const MAX_SAMPLES_AGE_MS = 60 * MINUTE;
/** How far ahead a time is given at all. */
const MAX_AHEAD_MS = 36 * 60 * MINUTE;
/** 36 hours even at the fastest plausible slot time; a cheap bound before any arithmetic. */
const MAX_SLOTS_AHEAD = BigInt(MAX_AHEAD_MS / MIN_MS_PER_SLOT);
const MAX_BAND_MS = 120 * MINUTE;
/** Slots the chain must be past the target before it counts as reached. */
export const REACHED_MARGIN_SLOTS = 32n;
const STEPS = [1, 5, 15, 30, 60].map((m) => m * MINUTE);

interface SlotTiming {
  readonly mean: number;
  /** Half the band per slot, in ms. */
  readonly margin: number;
}

function timing(samples: readonly SlotSample[]): SlotTiming | SlotTimeUnknown {
  if (samples.length < MIN_SAMPLES) {
    return 'too_few_samples';
  }
  const valid = (s: SlotSample) =>
    Number.isFinite(s.slots) && Number.isFinite(s.seconds) && s.slots > 0 && s.seconds > 0;
  if (!samples.every(valid)) {
    return 'bad_samples';
  }
  const each = samples.map((s) => (s.seconds * 1000) / s.slots);
  const totalMs = samples.reduce((sum, s) => sum + s.seconds * 1000, 0);
  const mean = totalMs / samples.reduce((sum, s) => sum + s.slots, 0);
  const [low, high] = [Math.min(...each), Math.max(...each)];
  if (low < MIN_MS_PER_SLOT || high > MAX_MS_PER_SLOT) {
    return 'implausible_slot_time';
  }
  if ((high - low) / mean > MAX_RELATIVE_SPREAD) {
    return 'unstable_slot_time';
  }
  return { mean, margin: (high - low) / 2 + mean * DRIFT };
}

function freshness(input: SlotClockInput): SlotTimeUnknown | null {
  if (input.nowMs < input.currentSlotAtMs || input.nowMs < input.samplesAtMs) {
    return 'clock_behind';
  }
  if (input.nowMs - input.currentSlotAtMs > MAX_SLOT_AGE_MS) {
    return 'stale_slot';
  }
  return input.nowMs - input.samplesAtMs > MAX_SAMPLES_AGE_MS ? 'stale_samples' : null;
}

function rounded(ms: number, step: number, up: boolean): number {
  return (up ? Math.ceil(ms / step) : Math.round(ms / step)) * step;
}

function band(input: SlotClockInput, t: SlotTiming, ahead: bigint): SlotTime {
  const slots = Number(ahead);
  if (slots * t.mean > MAX_AHEAD_MS) {
    return { kind: 'unknown', reason: 'too_far' };
  }
  const atMs = input.currentSlotAtMs + slots * t.mean;
  const half = slots * t.margin;
  if (2 * half > MAX_BAND_MS) {
    return { kind: 'unknown', reason: 'too_uncertain' };
  }
  if (atMs + half <= input.nowMs) {
    return { kind: 'any_moment' };
  }
  const stepMs = STEPS.find((step) => step >= half) ?? MAX_BAND_MS;
  return {
    kind: 'estimate',
    aroundMs: rounded(atMs, stepMs, false),
    byMs: rounded(atMs + half, stepMs, true),
    stepMs,
  };
}

/** When `targetSlot` is likely to come, from the caller's reads; or why no time should be given. */
export function estimateSlotTime(input: SlotClockInput): SlotTime {
  const stale = freshness(input);
  if (stale !== null) {
    return { kind: 'unknown', reason: stale };
  }
  if (input.currentSlot >= input.targetSlot + REACHED_MARGIN_SLOTS) {
    return { kind: 'reached' };
  }
  const ahead = input.targetSlot - input.currentSlot;
  if (ahead <= 0n) {
    return { kind: 'any_moment' };
  }
  if (ahead > MAX_SLOTS_AHEAD) {
    return { kind: 'unknown', reason: 'too_far' };
  }
  const t = timing(input.samples);
  return typeof t === 'string' ? { kind: 'unknown', reason: t } : band(input, t, ahead);
}
