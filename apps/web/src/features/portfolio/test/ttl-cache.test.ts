import { describe, expect, it, vi } from 'vitest';
import { createTtlCache } from '../server/ttl-cache';

/** A clock the test moves by hand. */
function clock() {
  let now = 0;
  return {
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

function answering(...answers: (string | Error)[]) {
  const queue = [...answers];
  return vi.fn(() => {
    const next = queue.shift() ?? new Error('no answer left');
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  });
}

describe('createTtlCache', () => {
  it('shares one call between requests for the same key that arrive together', async () => {
    const cache = createTtlCache<string>({ freshForMs: 1000, maxEntries: 10, now: clock().now });
    const load = answering('a');
    await expect(Promise.all([cache('k', load), cache('k', load)])).resolves.toEqual(['a', 'a']);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('reuses an answer until it is stale, counted from when it arrived', async () => {
    const time = clock();
    const cache = createTtlCache<string>({ freshForMs: 1000, maxEntries: 10, now: time.now });
    const load = answering('first', 'second');
    await cache('k', load);
    time.advance(999);
    await expect(cache('k', load)).resolves.toBe('first');
    time.advance(1);
    await expect(cache('k', load)).resolves.toBe('second');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('does not keep an answer `keep` refuses, and keeps the next one it takes', async () => {
    const cache = createTtlCache<string>({
      freshForMs: 1000,
      maxEntries: 10,
      now: clock().now,
      keep: (answer) => answer !== 'half',
    });
    const load = answering('half', 'whole');
    await expect(Promise.all([cache('k', load), cache('k', load)])).resolves.toEqual([
      'half',
      'half',
    ]);
    expect(load).toHaveBeenCalledTimes(1);
    await expect(cache('k', load)).resolves.toBe('whole');
    await expect(cache('k', load)).resolves.toBe('whole');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('asks again when the clock steps back to before the answer arrived', async () => {
    const time = clock();
    time.advance(10_000);
    const cache = createTtlCache<string>({ freshForMs: 1000, maxEntries: 10, now: time.now });
    const load = answering('first', 'second');
    await cache('k', load);
    // An hour back: the answer's age is unknowable, so it isn't reused for an hour.
    time.advance(-3_600_000);
    await expect(cache('k', load)).resolves.toBe('second');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('keeps sharing a call that is still running, however long it takes', async () => {
    const time = clock();
    const cache = createTtlCache<string>({ freshForMs: 1000, maxEntries: 10, now: time.now });
    let finish: (value: string) => void = () => undefined;
    const load = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        }),
    );
    const first = cache('k', load);
    time.advance(5000);
    const second = cache('k', load);
    finish('slow');
    await expect(Promise.all([first, second])).resolves.toEqual(['slow', 'slow']);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('does not keep a failure: the next request asks again', async () => {
    const cache = createTtlCache<string>({ freshForMs: 1000, maxEntries: 10, now: clock().now });
    const load = answering(new Error('down'), 'back');
    await expect(cache('k', load)).rejects.toThrow('down');
    await expect(cache('k', load)).resolves.toBe('back');
  });

  it('keeps the newer answer when an older call comes back after it', async () => {
    const cache = createTtlCache<string>({ freshForMs: 1000, maxEntries: 10, now: clock().now });
    // A page load asks, the user sends money and refreshes, and the first call is still out.
    let finish!: (value: string) => void;
    const slow = cache('k', () => new Promise<string>((resolve) => (finish = resolve)));
    await cache('k', answering('after the send'), { refresh: true });
    finish('before the send');
    await slow;
    await expect(cache('k', answering())).resolves.toBe('after the send');
  });

  it('keeps the newer answer when an older call fails after it', async () => {
    const cache = createTtlCache<string>({ freshForMs: 1000, maxEntries: 10, now: clock().now });
    let fail!: (reason: Error) => void;
    const slow = cache('k', () => new Promise<string>((_resolve, reject) => (fail = reject)));
    await cache('k', answering('after the send'), { refresh: true });
    fail(new Error('down'));
    await expect(slow).rejects.toThrow('down');
    await expect(cache('k', answering())).resolves.toBe('after the send');
  });

  it('keeps keys apart', async () => {
    const cache = createTtlCache<string>({ freshForMs: 1000, maxEntries: 10, now: clock().now });
    await expect(cache('a', answering('for a'))).resolves.toBe('for a');
    await expect(cache('b', answering('for b'))).resolves.toBe('for b');
  });

  it('drops the oldest keys past its limit', async () => {
    const cache = createTtlCache<string>({ freshForMs: 1000, maxEntries: 2, now: clock().now });
    const loadA = answering('a1', 'a2');
    await cache('a', loadA);
    await cache('b', answering('b'));
    await cache('c', answering('c'));
    await expect(cache('a', loadA)).resolves.toBe('a2');
    expect(loadA).toHaveBeenCalledTimes(2);
  });

  it('keeps as many as its limit, the last asked for among them', async () => {
    const cache = createTtlCache<string>({ freshForMs: 1000, maxEntries: 2, now: clock().now });
    await cache('a', answering('a1'));
    await cache('b', answering('b1'));
    await expect(cache('a', answering())).resolves.toBe('a1');
    // Asked for again, `a` is the newer of the two, so `c` takes the place of `b`.
    await cache('a', answering('a2'), { refresh: true });
    await cache('c', answering('c1'));
    await expect(cache('a', answering())).resolves.toBe('a2');
    await expect(cache('b', answering('b2'))).resolves.toBe('b2');
  });
});
