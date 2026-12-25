import { describe, expect, it } from 'vitest';
import { BOARD, CHIPS, CORNERS, FEE, smallParts } from '../board-plan';

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** How far a corner's gold ring, and the fee's gold pads, reach as board-art.ts draws them. */
const RING = 0.17;
const PADS = 0.1;

const chips = CHIPS.map((chip) => ({ ...chip, name: chip.label }));
const corners = CORNERS.map(([x, y]) => ({
  name: `ring at ${String(x)}, ${String(y)}`,
  x,
  y,
  width: RING * 2,
  height: RING * 2,
}));
const fee = {
  name: 'the empty fee place',
  x: FEE.x,
  y: FEE.y,
  width: FEE.size + PADS * 2,
  height: FEE.size + PADS * 2,
};

const overlap = (a: Box, b: Box): boolean =>
  Math.abs(a.x - b.x) < (a.width + b.width) / 2 && Math.abs(a.y - b.y) < (a.height + b.height) / 2;

const onBoard = ({ x, y, width, height }: Box): boolean =>
  Math.abs(x) + width / 2 <= BOARD.width / 2 && Math.abs(y) + height / 2 <= BOARD.height / 2;

const pairsOf = <T>(list: readonly T[]): (readonly [T, T])[] =>
  list.flatMap((a, index) => list.slice(index + 1).map((b) => [a, b] as const));

describe("the phone's circuit board", () => {
  const parts = smallParts();

  it('has small parts, every one of them with a size', () => {
    expect(parts.length).toBeGreaterThan(20);
    for (const { width, height, depth } of parts) {
      expect(Math.min(width, height, depth)).toBeGreaterThan(0);
    }
  });

  it('keeps everything on the board', () => {
    for (const box of [...parts, ...chips, ...corners, fee]) {
      expect(box).toSatisfy(onBoard);
    }
  });

  it('puts no small part on a chip, a corner ring or the empty fee place', () => {
    const under = [...chips, ...corners, fee];
    const covered = parts.flatMap((part) =>
      under.filter((box) => overlap(part, box)).map((box) => ({ part, on: box.name })),
    );
    expect(covered).toEqual([]);
  });

  it('puts no small part on another', () => {
    expect(pairsOf(parts).filter(([a, b]) => overlap(a, b))).toEqual([]);
  });

  it('keeps the chips, the corner rings and the fee place apart', () => {
    const met = pairsOf([...chips, ...corners, fee]).filter(([a, b]) => overlap(a, b));
    expect(met.map(([a, b]) => `${a.name} and ${b.name}`)).toEqual([]);
  });

  it('is the same board every time', () => {
    expect(smallParts()).toEqual(parts);
  });
});
