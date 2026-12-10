import {
  estimateSlotTime,
  type SlotTime,
  type SlotTimeUnknown,
  type TokenView,
} from '@voxsol/allowance';
import { TOKENS, type TokenSymbol } from '@voxsol/intents/tokens';

/**
 * A limit as a catalog key and values, never a finished sentence. The clock
 * and the performance samples are passed in, and nothing here reads a global
 * clock. Samples keep the RPC field names (slot, numSlots, samplePeriodSecs).
 * The list is newest slot first. A repeated slot, a slot that does not step
 * backward, or a newest slot more than an hour behind the slot just read (at
 * the slowest slot time the clock still treats as plausible) is not a clock:
 * the sentence is unknown and carries no time. estimateSlotTime never sees
 * those slots, and it is not called for them.
 *
 * A null risesAt is not a time, and estimateSlotTime is not called. It has
 * two meanings: the window is already full, or the total binds before the
 * window refills. reached, any_moment and unknown carry no clock time. The
 * amount is token base units. A rupee figure is a later slice's job, from
 * valueInPaise, and only for USDC and USDT, so a SOL sentence has none.
 */

/** One hour, and the slowest slot time estimateSlotTime still calls plausible. */
const HOUR_MS = 60 * 60 * 1000;
const SLOWEST_MS_PER_SLOT = 800;
/**
 * How far the newest sample may sit behind the slot just read. A larger gap
 * is a stale set of samples, even when the timestamps that came with them
 * are fresh. Equality is still an estimate: only a strictly greater lag is
 * refused here.
 */
export const STALE_SAMPLE_LAG_SLOTS = BigInt(HOUR_MS / SLOWEST_MS_PER_SLOT);

/** The slot read, when it was read, and the samples read with it. */
export interface LimitClock {
  readonly currentSlot: bigint;
  readonly currentSlotAtMs: number;
  readonly samples: readonly {
    readonly slot: bigint;
    readonly numSlots: bigint;
    readonly samplePeriodSecs: bigint;
  }[];
  readonly samplesAtMs: number;
  readonly nowMs: number;
}

/** The amount a sentence is about, in the token's base units. */
export interface LimitAmount {
  readonly symbol: TokenSymbol;
  readonly baseUnits: bigint;
  readonly decimals: number;
}

export type LimitSentence =
  | { readonly key: 'Allowance.limit.reached'; readonly amount: LimitAmount }
  | { readonly key: 'Allowance.limit.any_moment'; readonly amount: LimitAmount }
  | {
      readonly key: 'Allowance.limit.estimate';
      readonly amount: LimitAmount;
      readonly time: { readonly aroundMs: number; readonly byMs: number; readonly stepMs: number };
    }
  | {
      readonly key: 'Allowance.limit.unknown';
      readonly amount: LimitAmount;
      readonly reason: SlotTimeUnknown;
    }
  | { readonly key: 'Allowance.limit.no_refill'; readonly amount: LimitAmount }
  | { readonly key: 'Allowance.limit.window_full'; readonly amount: LimitAmount };

function amountOf(view: TokenView, symbol: TokenSymbol): LimitAmount {
  return { symbol, baseUnits: view.leftNow, decimals: TOKENS[symbol].decimals };
}

/**
 * Which null risesAt this is. The window is already full when it will not
 * refill and the total does not sit below what that window holds. A total
 * equal to that window is full: the total does not sit below it. Every
 * other null risesAt is the total (or no window at all) binding first, so
 * what is left does not rise.
 */
function nullRiseKey(view: TokenView): 'Allowance.limit.window_full' | 'Allowance.limit.no_refill' {
  const { window: recurring, total } = view;
  const windowFull =
    recurring !== null &&
    recurring.refillsAt === null &&
    (total === null || total >= recurring.available);
  return windowFull ? 'Allowance.limit.window_full' : 'Allowance.limit.no_refill';
}

/**
 * Samples estimateSlotTime must not see. Newest first means each next slot
 * is strictly older. A repeated or rising slot is a bad sample. A newest
 * slot too far behind the slot just read is a stale set.
 */
function sampleProblem(
  samples: LimitClock['samples'],
  currentSlot: bigint,
): 'bad_samples' | 'stale_samples' | null {
  for (let index = 1; index < samples.length; index += 1) {
    const previous = samples[index - 1];
    const next = samples[index];
    if (previous === undefined || next === undefined) return 'bad_samples';
    if (next.slot >= previous.slot) return 'bad_samples';
  }
  const newest = samples[0];
  if (newest !== undefined && currentSlot - newest.slot > STALE_SAMPLE_LAG_SLOTS) {
    return 'stale_samples';
  }
  return null;
}

function slotTime(risesAt: bigint, clock: LimitClock): SlotTime {
  return estimateSlotTime({
    targetSlot: risesAt,
    currentSlot: clock.currentSlot,
    currentSlotAtMs: clock.currentSlotAtMs,
    samplesAtMs: clock.samplesAtMs,
    nowMs: clock.nowMs,
    samples: clock.samples.map((sample) => ({
      slots: Number(sample.numSlots),
      seconds: Number(sample.samplePeriodSecs),
    })),
  });
}

/** reached, any_moment and unknown carry no clock time. Only an estimate reads byMs. */
function sentenceFor(time: SlotTime, amount: LimitAmount): LimitSentence {
  switch (time.kind) {
    case 'reached':
      return { key: 'Allowance.limit.reached', amount };
    case 'any_moment':
      return { key: 'Allowance.limit.any_moment', amount };
    case 'unknown':
      return { key: 'Allowance.limit.unknown', amount, reason: time.reason };
    case 'estimate':
      return {
        key: 'Allowance.limit.estimate',
        amount,
        time: { aroundMs: time.aroundMs, byMs: time.byMs, stepMs: time.stepMs },
      };
  }
}

/** Which sentence a token's limit gets. A null risesAt never reads `clock`. */
export function limitSentence(
  view: TokenView,
  symbol: TokenSymbol,
  clock: LimitClock,
): LimitSentence {
  const amount = amountOf(view, symbol);
  if (view.risesAt === null) return { key: nullRiseKey(view), amount };
  const problem = sampleProblem(clock.samples, clock.currentSlot);
  if (problem !== null) return { key: 'Allowance.limit.unknown', amount, reason: problem };
  return sentenceFor(slotTime(view.risesAt, clock), amount);
}
