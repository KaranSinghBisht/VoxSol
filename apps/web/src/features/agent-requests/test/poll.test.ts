import { describe, expect, it } from 'vitest';
import { pollDelayMs, POLL_SIGNED_OUT, reducePoll, type PollState } from '../poll';

function signIn(visible = true): PollState {
  return reducePoll(POLL_SIGNED_OUT, { type: 'sign-in', userId: 'user', now: 0, visible });
}

describe('when the inbox is read', () => {
  it('polls every 10 seconds only while the page is visible, once Claude can ask', () => {
    let state = reducePoll(signIn(), { type: 'ok', now: 0, canAsk: true });
    expect(pollDelayMs(state, 0)).toBe(10_000);
    expect(pollDelayMs(state, 4_000)).toBe(6_000);
    state = reducePoll(state, { type: 'hide' });
    expect(pollDelayMs(state, 4_000)).toBeNull();
    state = reducePoll(state, { type: 'show', now: 4_000 });
    expect(pollDelayMs(state, 4_000)).toBe(0);
  });

  it('reads once after sign-in and once each time the page is shown, when Claude cannot ask', () => {
    let state = signIn();
    expect(pollDelayMs(state, 0)).toBe(0);
    state = reducePoll(state, { type: 'ok', now: 1_000, canAsk: false });
    expect(pollDelayMs(state, 1_000)).toBeNull();
    expect(pollDelayMs(state, 30_000)).toBeNull();
    state = reducePoll(state, { type: 'hide' });
    expect(pollDelayMs(state, 30_000)).toBeNull();
    state = reducePoll(state, { type: 'show', now: 40_000 });
    expect(pollDelayMs(state, 40_000)).toBe(0);
  });

  it('does not keep a timer while a read is already in flight, or after sign-out', () => {
    expect(pollDelayMs(reducePoll(signIn(), { type: 'start' }), 0)).toBeNull();
    const gone = reducePoll(signIn(), { type: 'sign-out' });
    expect(pollDelayMs(gone, 0)).toBeNull();
    expect(gone.userId).toBeNull();
  });

  it('backs off by 20s, 40s, 80s and then 2 minutes after errors', () => {
    let state = reducePoll(signIn(), { type: 'fail', now: 0, retryAfterMs: null });
    expect(pollDelayMs(state, 0)).toBe(20_000);
    state = reducePoll(state, { type: 'fail', now: 20_000, retryAfterMs: null });
    expect(pollDelayMs(state, 20_000)).toBe(40_000);
    state = reducePoll(state, { type: 'fail', now: 60_000, retryAfterMs: null });
    expect(pollDelayMs(state, 60_000)).toBe(80_000);
    state = reducePoll(state, { type: 'fail', now: 140_000, retryAfterMs: null });
    expect(pollDelayMs(state, 140_000)).toBe(120_000);
    expect(state.fetchedSinceSignIn).toBe(false);
  });

  it('waits for Retry-After when it is longer than the backoff, and does not shorten a backoff', () => {
    const longer = reducePoll(signIn(), { type: 'fail', now: 0, retryAfterMs: 180_000 });
    expect(pollDelayMs(longer, 0)).toBe(180_000);
    const shorter = reducePoll(signIn(), { type: 'fail', now: 0, retryAfterMs: 5_000 });
    expect(pollDelayMs(shorter, 0)).toBe(20_000);
  });

  it('does not poll sooner than the remaining backoff when the page is shown again', () => {
    let state = reducePoll(signIn(), { type: 'fail', now: 0, retryAfterMs: null });
    state = reducePoll(state, { type: 'hide' });
    state = reducePoll(state, { type: 'show', now: 5_000 });
    expect(pollDelayMs(state, 5_000)).toBe(15_000);
  });

  it('treats a success while hidden as not yet read for the next time the page is shown', () => {
    let state = reducePoll(signIn(false), { type: 'start' });
    state = reducePoll(state, { type: 'ok', now: 0, canAsk: false });
    expect(state.fetchedSinceSignIn).toBe(true);
    expect(state.fetchedSinceVisible).toBe(false);
    expect(pollDelayMs({ ...state, visible: true }, 0)).toBe(0);
  });

  it('drops a different user and keeps the same one', () => {
    const read = reducePoll(signIn(), { type: 'ok', now: 0, canAsk: true });
    const same = reducePoll(read, { type: 'sign-in', userId: 'user', now: 5, visible: true });
    expect(same.canAsk).toBe(true);
    const other = reducePoll(read, { type: 'sign-in', userId: 'other', now: 5, visible: true });
    expect(other.canAsk).toBeNull();
    expect(other.fetchedSinceSignIn).toBe(false);
    expect(pollDelayMs(other, 5)).toBe(0);
  });

  it('forgets the backoff when asked to read again, without pretending a read already happened', () => {
    const failed = reducePoll(signIn(), { type: 'fail', now: 0, retryAfterMs: 180_000 });
    const again = reducePoll(failed, { type: 'again' });
    expect(again.failures).toBe(0);
    expect(pollDelayMs(again, 0)).toBe(0);
  });
});

describe('after the server refuses this user', () => {
  it('reads nothing more, failures or not, until the page is shown again', () => {
    let state = reducePoll(signIn(), { type: 'fail', now: 0, retryAfterMs: null });
    state = reducePoll(state, { type: 'halt', now: 20_000 });
    expect(pollDelayMs(state, 20_000)).toBeNull();
    expect(pollDelayMs(state, 10 * 60_000)).toBeNull();
    state = reducePoll(state, { type: 'hide' });
    expect(pollDelayMs(state, 10 * 60_000)).toBeNull();
    state = reducePoll(state, { type: 'show', now: 11 * 60_000 });
    expect(pollDelayMs(state, 11 * 60_000)).not.toBeNull();
  });

  it('stays stopped while Claude could ask, and reads again when the user asks it to', () => {
    let state = reducePoll(signIn(), { type: 'ok', now: 0, canAsk: true });
    state = reducePoll(state, { type: 'halt', now: 10_000 });
    expect(pollDelayMs(state, 20_000)).toBeNull();
    state = reducePoll(state, { type: 'again' });
    expect(pollDelayMs(state, 20_000)).toBe(0);
  });
});
