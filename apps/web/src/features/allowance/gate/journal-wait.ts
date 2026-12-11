import { JOURNAL_WAIT_MS } from './constants';

export type Delay = (ms: number) => Promise<void>;

/** The real timer. Tests pass their own, so a hang is not a two-second wait. */
export function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export type Answered<T> = { readonly ok: true; readonly value: T } | { readonly ok: false };

/**
 * What the journal answered, if it did so in time. IndexedDB can reject, and
 * in some browsers it never answers at all; neither may hold up somebody who
 * is trying to take their money home. An answer that comes late is dropped.
 */
export async function journalAnswer<T>(
  ask: () => Promise<T>,
  delay: Delay = waitMs,
): Promise<Answered<T>> {
  const gaveUp = delay(JOURNAL_WAIT_MS).then((): Answered<T> => ({ ok: false }));
  try {
    const answer = ask().then((value): Answered<T> => ({ ok: true, value }));
    return await Promise.race([answer, gaveUp]);
  } catch {
    return { ok: false };
  }
}
