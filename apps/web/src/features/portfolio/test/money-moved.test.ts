import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ASK_AGAIN_MS, askAfterMoves, moneyMoved } from '../money-moved';
import { BALANCES_FRESH_MS } from '../server/sources';

describe('the balances after the allowance moved money', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('are asked for at once, and once more when the server can no longer reuse older ones', () => {
    const ask = vi.fn();
    const stop = askAfterMoves(ask);
    expect(ask).not.toHaveBeenCalled();
    moneyMoved();
    vi.advanceTimersByTime(0);
    expect(ask).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(BALANCES_FRESH_MS);
    expect(ask).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(Math.max(...ASK_AGAIN_MS)).toBeGreaterThan(BALANCES_FRESH_MS);
    stop();
  });

  it('are asked for from the latest move, not once per move', () => {
    const ask = vi.fn();
    const stop = askAfterMoves(ask);
    moneyMoved();
    moneyMoved();
    vi.advanceTimersByTime(10_000);
    expect(ask).toHaveBeenCalledTimes(1);
    moneyMoved();
    vi.advanceTimersByTime(BALANCES_FRESH_MS);
    expect(ask).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(60_000);
    expect(ask).toHaveBeenCalledTimes(3);
    stop();
  });

  it('are not asked for once the card has gone, even for a move from before', () => {
    const ask = vi.fn();
    const stop = askAfterMoves(ask);
    moneyMoved();
    stop();
    moneyMoved();
    vi.advanceTimersByTime(60_000);
    expect(ask).not.toHaveBeenCalled();
  });

  it('are asked for once more when they first load just after a move, on another screen', () => {
    moneyMoved();
    vi.advanceTimersByTime(5_000);
    const ask = vi.fn();
    const stop = askAfterMoves(ask);
    vi.advanceTimersByTime(Math.max(...ASK_AGAIN_MS) - 5_001);
    expect(ask).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(ask).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(ask).toHaveBeenCalledTimes(1);
    stop();
  });

  it('are asked for once, as usual, when they load long after a move', () => {
    moneyMoved();
    vi.advanceTimersByTime(Math.max(...ASK_AGAIN_MS));
    const ask = vi.fn();
    const stop = askAfterMoves(ask);
    vi.advanceTimersByTime(60_000);
    expect(ask).not.toHaveBeenCalled();
    stop();
  });
});
