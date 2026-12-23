import { describe, expect, it } from 'vitest';
import {
  BAYER_8,
  CALM,
  colourAt,
  densityAt,
  FRINGE_TOP,
  HOUSE_STOPS,
  isLit,
  parseHex,
  patchAt,
  waveHeight,
} from '../dot-field-math';

describe('the dot wave', () => {
  it('reads six-digit hex and nothing else', () => {
    expect(parseHex('#ff7a1a')).toEqual([255, 122, 26]);
    expect(parseHex(' #FFFFFF ')).toEqual([255, 255, 255]);
    expect(parseHex('#fff')).toBeNull();
    expect(parseHex('red')).toBeNull();
    expect(parseHex('')).toBeNull();
    expect(HOUSE_STOPS).toHaveLength(3);
  });

  it('stays within its bounds, quiet or stirred', () => {
    for (let step = 0; step <= 50; step += 1) {
      const across = step / 50;
      for (const seconds of [0, 1.7, 33, 600]) {
        const quiet = waveHeight(across, seconds);
        const stirred = waveHeight(across, seconds, { energy: 1, pointer: across, lift: 1 });
        expect(quiet).toBeGreaterThanOrEqual(0.45);
        expect(quiet).toBeLessThanOrEqual(1.15);
        expect(stirred).toBeGreaterThanOrEqual(0.45);
        expect(stirred).toBeLessThanOrEqual(1.15);
      }
    }
  });

  it('rises under the pointer and not far from it', () => {
    const lifted = { energy: 0, pointer: 0.3, lift: 1 };
    expect(waveHeight(0.3, 5, lifted)).toBeGreaterThan(waveHeight(0.3, 5, CALM));
    expect(waveHeight(0.9, 5, lifted)).toBeCloseTo(waveHeight(0.9, 5, CALM), 5);
  });
});

describe('the dots', () => {
  it('uses every threshold from 0 to 63 once', () => {
    expect([...BAYER_8].sort((a, b) => a - b)).toEqual(Array.from({ length: 64 }, (_, at) => at));
  });

  it('lights a share of cells equal to the share asked for', () => {
    const lit = (density: number) => {
      let count = 0;
      for (let row = 0; row < 8; row += 1) {
        for (let column = 0; column < 8; column += 1) {
          if (isLit(column, row, density)) count += 1;
        }
      }
      return count;
    };
    expect(lit(0)).toBe(0);
    expect(lit(0.25)).toBe(16);
    expect(lit(0.5)).toBe(32);
    expect(lit(1)).toBe(64);
  });

  it('is solid along the foot, thin at the crest, and empty well above it', () => {
    let foot = 0;
    let middle = 0;
    let crest = 0;
    for (let column = 0; column < 200; column += 1) {
      foot += densityAt(column, 3, 0, 0);
      middle += densityAt(column, 3, 0.5, 0);
      crest += densityAt(column, 3, 0.98, 0);
      expect(densityAt(column, 3, FRINGE_TOP, 0)).toBe(0);
      expect(densityAt(column, 3, 2, 0)).toBe(0);
    }
    expect(foot / 200).toBeGreaterThan(0.95);
    expect(middle / 200).toBeGreaterThan(0.45);
    expect(middle / 200).toBeLessThan(foot / 200);
    expect(crest / 200).toBeLessThan(0.1);
  });

  it('leaves only a few stray dots above the crest, fewer the higher they are', () => {
    const strays = (up: number) => {
      let count = 0;
      for (let column = 0; column < 400; column += 1) {
        for (let row = 0; row < 8; row += 1) {
          if (isLit(column, row, densityAt(column, row, up, 0))) count += 1;
        }
      }
      return count;
    };
    const low = strays(1.02);
    const high = strays(1.25);
    expect(low).toBeGreaterThan(0);
    expect(low).toBeLessThan(3200 * 0.04);
    expect(high).toBeLessThan(low);
  });

  it('keeps its patches within bounds', () => {
    for (let at = 0; at < 500; at += 1) {
      const patch = patchAt(at * 7, at * 3, at * 0.37);
      expect(patch).toBeGreaterThan(0.7);
      expect(patch).toBeLessThan(1.1);
    }
  });
});

describe('the colours', () => {
  const count = (across: number, colours: number) => {
    const seen = new Map<number, number>();
    for (let row = 0; row < 16; row += 1) {
      for (let column = 0; column < 16; column += 1) {
        const colour = colourAt(across, column, row, colours);
        seen.set(colour, (seen.get(colour) ?? 0) + 1);
      }
    }
    return seen;
  };

  it('is the first colour at the left edge and the last at the right', () => {
    expect([...count(0, 3).keys()]).toEqual([0]);
    expect([...count(1, 3).keys()]).toEqual([2]);
    expect([...count(0.5, 3).keys()]).toEqual([1]);
  });

  it('never blends: between two colours the dots are one or the other', () => {
    const mixed = count(0.25, 3);
    expect([...mixed.keys()].sort()).toEqual([0, 1]);
    expect(mixed.get(0)).toBeGreaterThan(40);
    expect(mixed.get(1)).toBeGreaterThan(40);
  });

  it('has more of the next colour the further across', () => {
    expect(count(0.3, 3).get(1) ?? 0).toBeGreaterThan(count(0.2, 3).get(1) ?? 0);
  });

  it('answers the only colour when there is one', () => {
    expect(colourAt(0.7, 3, 4, 1)).toBe(0);
    expect(colourAt(0.7, 3, 4, 0)).toBe(0);
  });
});
