// "₹500 left until about 3:40 pm tomorrow": a reset slot as clock time, with
// an honest margin. Swig's windows are counted in slots, and a slot is not a
// fixed length of time (about 213 ms on mainnet on 7 Dec 2026, between 208
// and 218 ms over 30 one-minute samples), so a window ending 400,000 slots
// from now ends somewhere in a band of about an hour. Nothing here reads a
// network or a clock: the caller passes the slot it read and when, the
// performance samples it read (getRecentPerformanceSamples) and when, and
// the time now.
//
// How the estimate degrades, and when to show no time at all:
// - The margin grows with the distance: the slot-time spread in the samples,
//   but never under 1% (a quiet half hour of samples says little about the
//   next day), times the slots still to go.
// - No time is shown (kind 'unknown') when there are too few samples, a
//   sample is nonsense, the slot time is outside what a working chain does
//   (a halted or struggling cluster), the samples disagree by more than a
//   quarter, the slot or samples are stale, the clock runs behind the reads,
//   the target is more than about a month away, or the band is wider than
//   two hours. Say "later" or "when the limit resets" instead.
// - Once the latest the target could be has passed, it is 'reached'.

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
  | { readonly kind: 'reached' }
  | {
      readonly kind: 'estimate';
      /** The middle of the band. */
      readonly atMs: number;
      readonly earliestMs: number;
      readonly latestMs: number;
      /** Round the time shown to this: the band's half-width, rounded up to 1, 5, 15, 30 or 60 minutes. */
      readonly roundToMs: number;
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
/** The least margin assumed, per slot, relative to the mean. */
const MIN_RELATIVE_MARGIN = 0.01;
const MAX_SLOT_AGE_MS = 2 * MINUTE;
const MAX_SAMPLES_AGE_MS = 60 * MINUTE;
/** About 25 days at 213 ms. */
const MAX_SLOTS_AHEAD = 10_000_000n;
const MAX_BAND_MS = 120 * MINUTE;
const ROUNDING = [1, 5, 15, 30, 60].map((m) => m * MINUTE);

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
  return { mean, margin: Math.max((high - low) / 2, mean * MIN_RELATIVE_MARGIN) };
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

/** When `targetSlot` is likely to come, from the caller's reads; or why no time should be shown. */
export function estimateSlotTime(input: SlotClockInput): SlotTime {
  const stale = freshness(input);
  if (stale !== null) {
    return { kind: 'unknown', reason: stale };
  }
  const ahead = input.targetSlot - input.currentSlot;
  if (ahead <= 0n) {
    return { kind: 'reached' };
  }
  if (ahead > MAX_SLOTS_AHEAD) {
    return { kind: 'unknown', reason: 'too_far' };
  }
  const t = timing(input.samples);
  if (typeof t === 'string') {
    return { kind: 'unknown', reason: t };
  }
  const slots = Number(ahead);
  const atMs = input.currentSlotAtMs + slots * t.mean;
  const half = slots * t.margin;
  if (2 * half > MAX_BAND_MS) {
    return { kind: 'unknown', reason: 'too_uncertain' };
  }
  if (atMs + half <= input.nowMs) {
    return { kind: 'reached' };
  }
  const roundToMs = ROUNDING.find((step) => step >= half) ?? MAX_BAND_MS;
  return { kind: 'estimate', atMs, earliestMs: atMs - half, latestMs: atMs + half, roundToMs };
}
