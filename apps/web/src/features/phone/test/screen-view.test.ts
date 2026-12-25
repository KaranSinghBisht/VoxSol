import { describe, expect, it } from 'vitest';
import {
  BEATS,
  beatAt,
  CHECKING,
  LISTENING,
  LOOP_SECONDS,
  mixViews,
  SENT,
  viewAt,
  type ScreenView,
} from '../screen-view';

const PARTS = Object.keys(LISTENING) as (keyof ScreenView)[];

/** The loop a hundredth of a second at a time, from its start to just before it starts again. */
const MOMENTS = Array.from({ length: Math.ceil(LOOP_SECONDS * 100) }, (_, step) => step / 100);
const FRAMES = MOMENTS.map((seconds) => ({ seconds, view: viewAt(seconds) }));

const whole = (view: ScreenView) => view.check === 1 && view.lines === 1;
const firstWhen = (is: (view: ScreenView) => boolean): number =>
  FRAMES.find(({ view }) => is(view))?.seconds ?? Number.NaN;

describe("the payment the hero's phone plays", () => {
  it('keeps every part between nothing and all of it', () => {
    for (const { view } of FRAMES) {
      for (const part of PARTS) {
        expect(view[part]).toBeGreaterThanOrEqual(0);
        expect(view[part]).toBeLessThanOrEqual(1);
      }
    }
  });

  it('listens, then checks, then is sent, in that order', () => {
    expect(viewAt(0)).toEqual({ ...LISTENING, said: 0 });
    const heard = firstWhen((view) => view.said === 1);
    const checking = firstWhen((view) => view.check > 0);
    const checked = firstWhen(whole);
    const approved = firstWhen((view) => view.pressed > 0);
    const green = firstWhen((view) => view.sent > 0);
    const done = firstWhen((view) => view.sent === 1);
    const order = [0, heard, checking, checked, approved, green, done, LOOP_SECONDS];
    expect(order).not.toContain(Number.NaN);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(new Set(order).size).toBe(order.length);
  });

  it('shows nothing as pressed or sent before the check is whole', () => {
    const checked = firstWhen(whole);
    for (const { seconds, view } of FRAMES) {
      if (seconds < checked) expect([seconds, view.pressed, view.sent]).toEqual([seconds, 0, 0]);
    }
  });

  it('shows nothing as sent before Approve is pressed', () => {
    const approved = firstWhen((view) => view.pressed > 0);
    for (const { seconds, view } of FRAMES) {
      if (seconds <= approved) expect([seconds, view.sent]).toEqual([seconds, 0]);
    }
  });

  it('is no longer reading the check out once it is sent', () => {
    for (const { view } of FRAMES) if (view.sent > 0) expect(view.reading).toBe(0);
  });

  it('plays the same every time round', () => {
    for (const seconds of [0, 3, 6, 9]) {
      expect(viewAt(seconds + LOOP_SECONDS)).toEqual(viewAt(seconds));
    }
  });

  // A thousandth of a second moves a part a little. Anything more is a cut.
  const cuts = (from: number, to: number) => {
    const found = new Set<string>();
    for (let at = from; at < to; at += 0.001) {
      const [now, next] = [viewAt(at), viewAt(at + 0.001)];
      for (const part of PARTS) if (Math.abs(next[part] - now[part]) > 0.05) found.add(part);
    }
    return [...found];
  };

  it('moves without a cut from its start to its end', () => {
    expect(cuts(0, LOOP_SECONDS - 0.002)).toEqual([]);
  });

  it('comes back to its start without a cut', () => {
    expect(cuts(LOOP_SECONDS - 0.002, LOOP_SECONDS + 0.002)).toEqual([]);
  });
});

describe('the sentence of the headline that goes with it', () => {
  it('follows the loop in order, and starts again with it', () => {
    const said = FRAMES.map(({ seconds }) => beatAt(seconds));
    const turns = said.filter((beat, index) => beat !== said[index - 1]);
    expect(turns).toEqual(BEATS.map(([beat]) => beat));
    expect(beatAt(LOOP_SECONDS)).toBe(beatAt(0));
  });

  it('does not say "send" before the check is whole', () => {
    const send = FRAMES.find(({ seconds }) => beatAt(seconds) === 'send')?.seconds;
    expect(send).toBeGreaterThanOrEqual(firstWhen(whole));
  });
});

describe('the screens the steps rest on', () => {
  it('show as sent only the last of them', () => {
    expect(LISTENING).toMatchObject({ check: 0, pressed: 0, sent: 0 });
    expect(CHECKING).toMatchObject({ check: 1, lines: 1, pressed: 0, sent: 0 });
    expect(SENT.sent).toBe(1);
  });

  it('turn from one to the next by mixing every part', () => {
    expect(mixViews(LISTENING, SENT, 0)).toEqual(LISTENING);
    expect(mixViews(LISTENING, SENT, 1)).toEqual(SENT);
    const half = mixViews(LISTENING, SENT, 0.5);
    for (const part of PARTS) expect(half[part]).toBeCloseTo((LISTENING[part] + SENT[part]) / 2);
  });
});
