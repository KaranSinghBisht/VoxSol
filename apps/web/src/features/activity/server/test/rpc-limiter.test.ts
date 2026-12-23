import { describe, expect, it } from 'vitest';
import { createCursorMemory, CURSOR_LIFETIME_MS } from '../issued-cursors';
import {
  ACTIVITY_CALLS_PER_SECOND,
  createCallLimiter,
  limitedChain,
  LimiterBusy,
  MAX_WAIT_MS,
} from '../rpc-limiter';
import { fakeChain } from './fixtures';

/** A limiter on a clock the test moves, whose waits are recorded and finish at once. */
function testLimiter() {
  const waits: number[] = [];
  let now = 1_000_000;
  const limiter = createCallLimiter({
    perSecond: ACTIVITY_CALLS_PER_SECOND,
    maxWaitMs: MAX_WAIT_MS,
    now: () => now,
    wait: (ms) => {
      waits.push(ms);
      return Promise.resolve();
    },
  });
  return { limiter, waits, advance: (ms: number) => (now += ms) };
}

const work = () => Promise.resolve('done');

describe('the instance’s limiter on provider calls', () => {
  it('spaces calls 200 ms apart: 5 a second', async () => {
    const { limiter, waits } = testLimiter();
    const signal = new AbortController().signal;
    await Promise.all(Array.from({ length: 6 }, () => limiter.run(work, signal)));
    expect(ACTIVITY_CALLS_PER_SECOND).toBe(5);
    expect(waits).toEqual([200, 400, 600, 800, 1000]);
  });

  it('refuses at once a call that would wait past its limit, instead of queueing it', async () => {
    const { limiter, waits } = testLimiter();
    const signal = new AbortController().signal;
    const allowed = Math.floor(MAX_WAIT_MS / 200) + 1;
    await Promise.all(Array.from({ length: allowed }, () => limiter.run(work, signal)));
    await expect(limiter.run(work, signal)).rejects.toBeInstanceOf(LimiterBusy);
    expect(waits.at(-1)).toBe(MAX_WAIT_MS);
  });

  it('is free again once the time has passed, and never runs work for a page that gave up', async () => {
    const { limiter, waits, advance } = testLimiter();
    const signal = new AbortController().signal;
    await limiter.run(work, signal);
    advance(200);
    await limiter.run(work, signal);
    expect(waits).toEqual([]);
    const gone = new AbortController();
    gone.abort();
    let ran = false;
    const stopped = limiter.run(() => {
      ran = true;
      return work();
    }, gone.signal);
    await expect(stopped).rejects.toThrow();
    expect(ran).toBe(false);
  });

  it('puts all three of Activity’s reads through it', async () => {
    let runs = 0;
    const counting = {
      run: <T>(call: () => Promise<T>) => {
        runs += 1;
        return call();
      },
    };
    const chain = limitedChain(fakeChain({}), counting, new AbortController().signal);
    await chain.accounts([]);
    await chain.signatures('x', { before: null, limit: 1 });
    await chain.transaction('y');
    expect(runs).toBe(3);
  });
});

describe('the cursors this instance handed out', () => {
  it('knows a cursor only for the user it went to, and only for half an hour', () => {
    let now = 0;
    const memory = createCursorMemory(() => now);
    memory.remember('alice', 'c1');
    expect(memory.knows('alice', 'c1')).toBe(true);
    expect(memory.knows('bob', 'c1')).toBe(false);
    expect(memory.knows('alice', 'c2')).toBe(false);
    now = CURSOR_LIFETIME_MS - 1;
    expect(memory.knows('alice', 'c1')).toBe(true);
    now = CURSOR_LIFETIME_MS;
    expect(memory.knows('alice', 'c1')).toBe(false);
  });
});
