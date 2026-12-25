import { describe, expect, it } from 'vitest';
import { COINS, FEE, LIMIT, limitDots, TRAY, WAYS, wayDots, WELLS, type Well } from '../tray-plan';

const wells: readonly (Well & { readonly name: string })[] = [
  ...Object.entries(WELLS).map(([name, well]) => ({ name, ...well })),
  ...COINS.map((coin) => ({ name: coin.symbol, ...coin })),
  { name: 'fee', ...FEE },
];

/** How far a point is outside a well with round corners; negative inside it. */
function outside(well: Well, x: number, y: number): number {
  const over = [
    Math.abs(x - well.x) - (well.width / 2 - well.corner),
    Math.abs(y - well.y) - (well.height / 2 - well.corner),
  ] as const;
  return Math.hypot(Math.max(over[0], 0), Math.max(over[1], 0)) - well.corner;
}

const pairsOf = <T>(list: readonly T[]): (readonly [T, T])[] =>
  list.flatMap((a, index) => list.slice(index + 1).map((b) => [a, b] as const));

/** The width of the wall between two wells, taking each as a box. */
const wallBetween = (a: Well, b: Well): number =>
  Math.max(
    Math.abs(a.x - b.x) - (a.width + b.width) / 2,
    Math.abs(a.y - b.y) - (a.height + b.height) / 2,
  );

describe("the tray inside the 3D phone's plan", () => {
  it('leaves a wall round every place', () => {
    for (const { x, y, width, height } of wells) {
      expect(TRAY.width / 2 - Math.abs(x) - width / 2).toBeGreaterThan(0.1);
      expect(TRAY.height / 2 - Math.abs(y) - height / 2).toBeGreaterThan(0.1);
    }
    const thin = pairsOf(wells).filter(([a, b]) => wallBetween(a, b) < 0.1);
    expect(thin.map(([a, b]) => `${a.name} and ${b.name}`)).toEqual([]);
  });

  it("cuts the fee's place like a coin's", () => {
    for (const coin of COINS) {
      expect([FEE.width, FEE.height, FEE.y]).toEqual([coin.width, coin.height, coin.y]);
    }
  });

  it('keeps every dot on the tray, clear of the places cut into it', () => {
    const dots = [...wayDots(), ...limitDots()];
    const fallen = dots.flatMap(({ x, y }) =>
      wells.filter((well) => outside(well, x, y) < 0.04).map((well) => ({ x, y, in: well.name })),
    );
    expect(fallen).toEqual([]);
    for (const { x, y } of dots) {
      expect(Math.abs(x)).toBeLessThan(TRAY.width / 2 - 0.1);
      expect(Math.abs(y)).toBeLessThan(TRAY.height / 2 - 0.1);
    }
  });

  it('leads from the voice and both keys to the check, and from the check to each coin', () => {
    const near = (point: readonly [number, number]) =>
      [...wells].sort((a, b) => outside(a, ...point) - outside(b, ...point))[0]?.name;
    const ends = WAYS.map(({ points }) => {
      const [from, to] = [points[0], points.at(-1)];
      return from === undefined || to === undefined ? [] : [near(from), near(to)];
    });
    expect(ends.slice(0, 3)).toEqual([
      ['voice', 'check'],
      ['passkey', 'check'],
      ['ai', 'check'],
    ]);
    expect(ends.slice(3).map(([, to]) => to)).toEqual(['USDC', 'USDT', 'SOL']);
  });

  it('leads nothing to the empty place for a fee', () => {
    for (const { x, y } of wayDots()) expect(outside(FEE, x, y)).toBeGreaterThan(0.6);
  });

  it("fills the ring round the AI's key only as far as its limit", () => {
    const ring = limitDots();
    expect(ring).toHaveLength(LIMIT.dots);
    expect(ring.map((dot) => dot.within)).toEqual(ring.map((_, index) => index < LIMIT.within));
    expect(LIMIT.within).toBeLessThan(LIMIT.dots);
  });
});
