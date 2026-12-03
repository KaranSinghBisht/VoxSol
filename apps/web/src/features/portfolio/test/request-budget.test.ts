import { describe, expect, it } from 'vitest';
import { createRequestBudget } from '../server/request-budget';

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

function spend(take: (userId: string) => { ok: boolean }, userId: string, times: number) {
  return Array.from({ length: times }, () => take(userId).ok);
}

describe('createRequestBudget', () => {
  it('allows a burst of 10, then refuses with the seconds until a request is free', () => {
    const take = createRequestBudget({ burst: 10, perMinute: 30, now: clock().now });
    expect(spend(take, 'alice', 10)).toEqual(Array<boolean>(10).fill(true));
    expect(take('alice')).toEqual({ ok: false, retryAfterSeconds: 2 });
  });

  it('refills nothing when the clock steps backwards, and still names a short wait', () => {
    const time = clock();
    time.advance(3_600_000);
    const take = createRequestBudget({ burst: 10, perMinute: 30, now: time.now });
    spend(take, 'alice', 10);
    time.advance(-3_600_000);
    expect(take('alice')).toEqual({ ok: false, retryAfterSeconds: 2 });
  });

  it('gives back one request every 2 seconds at 30 a minute', () => {
    const time = clock();
    const take = createRequestBudget({ burst: 10, perMinute: 30, now: time.now });
    spend(take, 'alice', 10);
    time.advance(1999);
    expect(take('alice')).toEqual({ ok: false, retryAfterSeconds: 1 });
    time.advance(1);
    expect(take('alice')).toEqual({ ok: true });
    expect(take('alice').ok).toBe(false);
  });

  it('keeps up 30 a minute, and no more', () => {
    const time = clock();
    const take = createRequestBudget({ burst: 10, perMinute: 30, now: time.now });
    spend(take, 'alice', 10);
    let allowed = 0;
    for (let second = 0; second < 60; second += 1) {
      time.advance(1000);
      if (take('alice').ok) allowed += 1;
    }
    expect(allowed).toBe(30);
  });

  it('never holds more than the burst, however long a user waits', () => {
    const time = clock();
    const take = createRequestBudget({ burst: 10, perMinute: 30, now: time.now });
    take('alice');
    time.advance(60 * 60 * 1000);
    expect(spend(take, 'alice', 11).filter(Boolean)).toHaveLength(10);
  });

  it("keeps each user's budget apart", () => {
    const take = createRequestBudget({ burst: 1, perMinute: 30, now: clock().now });
    expect(take('alice').ok).toBe(true);
    expect(take('alice').ok).toBe(false);
    expect(take('bob').ok).toBe(true);
  });

  it('forgets the users who asked least recently, past its limit', () => {
    const take = createRequestBudget({ burst: 1, perMinute: 30, now: clock().now, maxUsers: 2 });
    take('alice');
    take('bob');
    expect(take('bob').ok).toBe(false);
    take('carol');
    // Alice was forgotten, so she starts over; Bob, more recent, was kept.
    expect(take('bob').ok).toBe(false);
    expect(take('alice').ok).toBe(true);
    expect(take('carol').ok).toBe(false);
  });
});
