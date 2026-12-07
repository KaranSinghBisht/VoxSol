// How Swig's recurring limits refill, as the program does it, so the app can
// say "₹500 left until 3:40 pm tomorrow" from the account alone.
//
// Two different rules, both in state/src/action:
// - TokenRecurringLimit and SolRecurringLimit (the trade role's caps) use
//   fixed windows. A spend at slot s refills the cap when
//   s - last_reset > window, and then sets last_reset to the start of the
//   window holding s: floor(s / window) * window. Windows are aligned to slot
//   0, not to the first spend, so a full cap just before a boundary and
//   another just after it are both allowed.
// - TokenRecurringDestinationLimit (the pay role's per-contact caps) uses a
//   rolling window: the refill sets last_reset to the spend's own slot.
// In both, a spend larger than the whole cap never triggers a refill, and the
// refill happens only when someone spends: the stored counter stays stale
// until then.

export interface RecurringCounter {
  readonly window: bigint;
  readonly limit: bigint;
  readonly current: bigint;
  readonly lastReset: bigint;
}

export type WindowRule = 'fixed' | 'rolling';

/** What the role may spend at `slot`, refills included. */
export function availableAt(counter: RecurringCounter, slot: bigint): bigint {
  return slot - counter.lastReset > counter.window ? counter.limit : counter.current;
}

/** The first slot at which an unspent window refills to the full cap. */
export function refillSlot(counter: RecurringCounter): bigint {
  return counter.lastReset + counter.window + 1n;
}

export type SpendResult =
  { readonly ok: true; readonly next: RecurringCounter } | { readonly ok: false };

/** The program's check for one spend, without touching the chain. */
export function spend(
  counter: RecurringCounter,
  amount: bigint,
  slot: bigint,
  rule: WindowRule,
): SpendResult {
  let { current, lastReset } = counter;
  if (slot - lastReset > counter.window && amount <= counter.limit) {
    current = counter.limit;
    lastReset = rule === 'fixed' ? (slot / counter.window) * counter.window : slot;
  }
  if (amount > current) {
    return { ok: false };
  }
  return { ok: true, next: { ...counter, current: current - amount, lastReset } };
}

/**
 * Slots for a window of `hours` at a measured slot time. Solana's slot time
 * is not fixed (it was about 400 ms for years and measured near 210 ms on
 * mainnet in December 2026), so a window chosen in slots drifts in wall-clock
 * time; re-measure before choosing one.
 */
export function windowSlots(hours: number, millisecondsPerSlot: number): bigint {
  if (hours <= 0 || millisecondsPerSlot <= 0) {
    throw new RangeError('Hours and slot time must be positive');
  }
  return BigInt(Math.round((hours * 3_600_000) / millisecondsPerSlot));
}
