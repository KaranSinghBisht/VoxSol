import { act } from 'react';

/** The real ones, taken before a test fakes the clock. */
const nextTurn = setImmediate;
const wait = setTimeout;

/** How long `until` waits before the test fails: 2,000 looks, 5 ms apart. */
const LOOKS = 2_000;
const BETWEEN_MS = 5;

/** Lets answers already on their way arrive: a fake server's body takes a few turns to read. */
async function arrivals(): Promise<void> {
  for (let turn = 0; turn < 4; turn += 1) {
    await new Promise((resolve) => nextTurn(resolve));
  }
}

/** Tells React a test is driving it. React also reads window.event to rank an update. */
export function allowAct(): void {
  const page = globalThis as { window?: unknown; IS_REACT_ACT_ENVIRONMENT?: boolean };
  page.window ??= {};
  page.IS_REACT_ACT_ENVIRONMENT = true;
}

/** Runs something that changes what React shows, and waits until answers have come and it has settled. */
export function settle(work: () => unknown): Promise<void> {
  return act(async () => {
    await work();
    await arrivals();
  });
}

/** A short wait in real time, whatever clock the test fakes. */
export function moment(): Promise<void> {
  return new Promise((resolve) => wait(resolve, BETWEEN_MS));
}

/**
 * Waits until `ready` says so, for work that ends in its own time: a hash or
 * a signature is made on another thread, so no number of turns is enough.
 */
export async function settledUntil(ready: () => boolean, missing: () => string): Promise<void> {
  for (let look = 0; look < LOOKS; look += 1) {
    if (ready()) return;
    await settle(moment);
  }
  throw new Error(missing());
}
