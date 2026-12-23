import { describe, expect, it } from 'vitest';
import { placeList, ROW, type Anchor } from '../select-place';

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

function anchor(top: number, left: number, width = 200, height = 48): Anchor {
  return { top, bottom: top + height, left, right: left + width, width };
}

describe('placeList', () => {
  it('opens under the button when there is room', () => {
    const place = placeList(anchor(200, 300), DESKTOP, 3, 'start');
    expect(place.top).toBe(200 + 48 + 6);
    expect(place.bottom).toBeNull();
    expect(place.left).toBe(300);
    expect(place.right).toBeNull();
    expect(place.minWidth).toBe(200);
    expect(place.maxHeight).toBe(3 * ROW + 14);
  });

  it('opens above when the room below is too small and there is more above', () => {
    const place = placeList(anchor(780, 300), DESKTOP, 30, 'start');
    expect(place.top).toBeNull();
    expect(place.bottom).toBe(900 - 780 + 6);
  });

  it('lines up with the right edge when asked, measured from the right', () => {
    const place = placeList(anchor(100, 1000, 240), DESKTOP, 30, 'end');
    expect(place.left).toBeNull();
    expect(place.right).toBe(1440 - 1240);
  });

  it('is never taller than eight options, and scrolls instead', () => {
    expect(placeList(anchor(100, 300), DESKTOP, 110, 'start').maxHeight).toBe(8 * ROW + 14);
  });

  it('never leaves the window, in height or in width', () => {
    for (const top of [0, 150, 400, 700, 796]) {
      for (const align of ['start', 'end'] as const) {
        const place = placeList(anchor(top, 20, 350), PHONE, 110, align);
        const edge = place.top ?? place.bottom ?? 0;
        expect(edge + place.maxHeight).toBeLessThanOrEqual(PHONE.height);
        const side = place.left ?? place.right ?? 0;
        expect(side).toBeGreaterThanOrEqual(12);
        expect(side + place.maxWidth).toBeLessThanOrEqual(PHONE.width);
        expect(place.minWidth).toBeLessThanOrEqual(place.maxWidth);
      }
    }
  });

  it('keeps off the window edge even when the button touches it', () => {
    expect(placeList(anchor(100, 0, 120), PHONE, 3, 'start').left).toBe(12);
  });
});
