import { describe, expect, it } from 'vitest';
import { secondsRemaining, stillWaiting, waitPhrase } from '../countdown';

describe('the countdown from the moment the answer arrived', () => {
  const row = { secondsLeft: 480, receivedAt: 1_000 };

  it('counts whole seconds from receipt and never adds time when the clock steps backward', () => {
    expect(secondsRemaining(row, 1_000)).toBe(480);
    expect(secondsRemaining(row, 61_000)).toBe(420);
    expect(secondsRemaining({ secondsLeft: 10, receivedAt: 5_000 }, 4_000)).toBe(10);
  });

  it('reaches zero and stays there, which is when the row leaves', () => {
    expect(secondsRemaining({ secondsLeft: 10, receivedAt: 0 }, 10_000)).toBe(0);
    expect(stillWaiting({ secondsLeft: 10, receivedAt: 0 }, 9_999)).toBe(true);
    expect(stillWaiting({ secondsLeft: 10, receivedAt: 0 }, 10_000)).toBe(false);
  });

  it('says whole minutes, floored, and a minute of its own under sixty seconds', () => {
    expect(waitPhrase(480)).toEqual({ key: 'waitsMinutes', count: 8 });
    expect(waitPhrase(120)).toEqual({ key: 'waitsMinutes', count: 2 });
    expect(waitPhrase(119)).toEqual({ key: 'waitsMinute' });
    expect(waitPhrase(60)).toEqual({ key: 'waitsMinute' });
    expect(waitPhrase(59)).toEqual({ key: 'waitsSoon' });
  });
});
