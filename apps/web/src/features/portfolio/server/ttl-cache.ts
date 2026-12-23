import 'server-only';

export interface TtlCacheOptions<V> {
  /** How long an answer is reused, counted from when it arrived. */
  readonly freshForMs: number;
  /** Keys kept at once; past it, the oldest are dropped. */
  readonly maxEntries: number;
  /** The clock, in milliseconds. Tests move it. */
  readonly now?: () => number;
  /** Whether an answer is worth keeping. Everything is, unless said. */
  readonly keep?: (answer: V) => boolean;
}

export interface TtlReadOptions {
  /** Skip a kept answer and load anew (the new answer is then kept), as after a send. */
  readonly refresh?: boolean;
}

/** Answers `key` from the cache, or by calling `load` and keeping its answer. */
export type TtlCache<V> = (
  key: string,
  load: () => Promise<V>,
  options?: TtlReadOptions,
) => Promise<V>;

interface Entry<V> {
  readonly answer: Promise<V>;
  /** When the answer arrived: the start of time, while the call still runs. */
  readonly since: number;
  /** When the answer stops being reused: never, while the call still runs. */
  readonly expiresAt: number;
}

/**
 * Keeps each key's answer for `freshForMs`, and shares one call between
 * requests that ask for the same key while it runs, so a burst of identical
 * requests makes one upstream call. A failure is not kept, nor an answer
 * `keep` refuses: the next request asks again.
 *
 * A request that stops waiting never cancels the call, because others may be
 * waiting on it too: it ends on its own timeout (UPSTREAM_TIMEOUT_MS), and
 * its answer still fills the cache.
 *
 * In memory, so per server instance: instances don't share it and a cold
 * start empties it. For balances and prices that costs at most an extra
 * upstream call now and then.
 */
export function createTtlCache<V>(options: TtlCacheOptions<V>): TtlCache<V> {
  const now = options.now ?? Date.now;
  const entries = new Map<string, Entry<V>>();

  return (key, load, read = {}) => {
    const cached = entries.get(key);
    const at = now();
    // A clock that stepped back to before the answer arrived can't say how
    // old it is, so it is asked for again rather than reused for too long.
    const usable = cached !== undefined && at >= cached.since && at < cached.expiresAt;
    if (usable && read.refresh !== true) return cached.answer;

    const answer = load();
    entries.delete(key);
    entries.set(key, {
      answer,
      since: Number.NEGATIVE_INFINITY,
      expiresAt: Number.POSITIVE_INFINITY,
    });
    dropOldest(entries, options.maxEntries);
    answer.then(
      (value) => {
        if (entries.get(key)?.answer !== answer) return;
        if (options.keep?.(value) === false) {
          entries.delete(key);
          return;
        }
        const arrived = now();
        entries.set(key, { answer, since: arrived, expiresAt: arrived + options.freshForMs });
      },
      () => {
        if (entries.get(key)?.answer === answer) entries.delete(key);
      },
    );
    return answer;
  };
}

/** A Map iterates in insertion order, so the first keys are the oldest. */
function dropOldest<V>(entries: Map<string, Entry<V>>, maxEntries: number): void {
  for (const key of entries.keys()) {
    if (entries.size <= maxEntries) return;
    entries.delete(key);
  }
}
