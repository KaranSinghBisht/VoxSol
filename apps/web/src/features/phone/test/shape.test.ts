import { describe, expect, it } from 'vitest';
import {
  cap,
  emptySolid,
  fillet,
  plate,
  roundedOutline,
  stripsOf,
  sweep,
  type Bead,
  type Rim,
  type Solid,
} from '../shape';

type Point = readonly [number, number, number];

const SIZES = [
  { name: 'a phone', width: 7, height: 14, corner: 1.3 },
  { name: 'a wide chip', width: 2.4, height: 0.7, corner: 0.05 },
  { name: 'a button, round at its ends', width: 0.4, height: 2, corner: 0.2 },
] as const;

const outlineOf = (size: (typeof SIZES)[number]) =>
  roundedOutline(size.width, size.height, size.corner);

/** The area inside an outline whose last point joins its first. Below zero if it runs clockwise. */
function areaOf(outline: readonly Rim[]): number {
  return outline.reduce((sum, a, index) => {
    const b = outline[(index + 1) % outline.length] ?? a;
    return sum + (a.x * b.y - b.x * a.y) / 2;
  }, 0);
}

describe.each(SIZES)('the outline of $name', (size) => {
  const outline = outlineOf(size);
  const { width, height, corner } = size;

  it('is exactly as large as asked, and about the middle', () => {
    const [xs, ys] = [outline.map(({ x }) => x), outline.map(({ y }) => y)];
    expect(Math.max(...xs)).toBeCloseTo(width / 2, 9);
    expect(Math.min(...xs)).toBeCloseTo(-width / 2, 9);
    expect(Math.max(...ys)).toBeCloseTo(height / 2, 9);
    expect(Math.min(...ys)).toBeCloseTo(-height / 2, 9);
  });

  it('closes on itself, once round and anticlockwise, with only its corners cut off', () => {
    const square = width * height;
    // A plain round corner leaves out more than these softer ones do.
    expect(areaOf(outline)).toBeGreaterThan(square - (4 - Math.PI) * corner ** 2 - 1e-9);
    expect(areaOf(outline)).toBeLessThan(square);
  });

  it('points straight out of itself all the way round', () => {
    for (const rim of outline) {
      expect(Math.hypot(rim.nx, rim.ny)).toBeCloseTo(1, 9);
      // Every other point is behind the line that touches the outline here.
      const ahead = outline.map(({ x, y }) => (x - rim.x) * rim.nx + (y - rim.y) * rim.ny);
      expect(Math.max(...ahead)).toBeLessThan(1e-9);
    }
  });
});

const threes = (list: readonly number[]): Point[] =>
  Array.from({ length: list.length / 3 }, (_, at) => [
    list[at * 3] ?? NaN,
    list[at * 3 + 1] ?? NaN,
    list[at * 3 + 2] ?? NaN,
  ]);

const minus = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Point, b: Point): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Point, b: Point): Point => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/** A solid's triangles, each with its corners, their normals, and which way its winding faces. */
function trianglesOf(solid: Solid) {
  const [points, normals] = [threes(solid.positions), threes(solid.normals)];
  return threes(solid.indices).map((corners) => {
    const at = corners.map((index) => points[index]) as [Point, Point, Point];
    const facing = cross(minus(at[1], at[0]), minus(at[2], at[0]));
    return { at, facing, normals: corners.map((index) => normals[index]) as Point[] };
  });
}

/** What a closed skin holds. Below zero if it is inside out. */
const volumeOf = (solid: Solid): number =>
  trianglesOf(solid).reduce((sum, { at }) => sum + dot(at[0], cross(at[1], at[2])) / 6, 0);

/** The edges only one triangle has: a closed skin has none. */
function openEdges(solid: Solid): string[] {
  const name = (point: Point) =>
    point.map((n) => (Math.round(n * 1e6) / 1e6 + 0).toFixed(6)).join();
  const edges = new Map<string, number>();
  for (const { at } of trianglesOf(solid)) {
    const names = at.map(name);
    names.forEach((from, index) => {
      const to = names[(index + 1) % 3] ?? from;
      if (from === to) return;
      const [key, way] = from < to ? [`${from} ${to}`, 1] : [`${to} ${from}`, -1];
      edges.set(key, (edges.get(key) ?? 0) + way);
    });
  }
  return [...edges].filter(([, sum]) => sum !== 0).map(([key]) => key);
}

/** What every solid must be for a graphics card to draw it, lit from the right side. */
function drawable(solid: Solid): void {
  const count = solid.positions.length / 3;
  expect(count).toBeGreaterThan(0);
  expect(solid.normals).toHaveLength(count * 3);
  expect(solid.uvs).toHaveLength(count * 2);
  expect(solid.indices.length % 3).toBe(0);
  expect(solid.indices.every((at) => Number.isInteger(at) && at >= 0 && at < count)).toBe(true);
  expect(new Set(solid.indices).size).toBe(count);
  for (const numbers of [solid.positions, solid.uvs]) {
    expect(numbers.every(Number.isFinite)).toBe(true);
  }
  for (const normal of threes(solid.normals)) expect(Math.hypot(...normal)).toBeCloseTo(1, 9);
  for (const { facing, normals } of trianglesOf(solid)) {
    if (Math.hypot(...facing) < 1e-9) continue;
    for (const normal of normals) expect(dot(facing, normal)).toBeGreaterThan(0);
  }
}

describe.each(SIZES)('a plate the shape of $name', (size) => {
  const [depth, bevel] = [0.2, 0.03];
  const outline = outlineOf(size);
  const solid = plate(outline, depth, bevel);

  it('has a point, a normal and a place in the picture for everything it draws', () => {
    drawable(solid);
  });

  it('faces outwards everywhere', () => {
    const points = threes(solid.positions);
    threes(solid.normals).forEach((normal, index) => {
      expect(dot(normal, points[index] ?? [NaN, NaN, NaN])).toBeGreaterThan(0);
    });
  });

  it('is closed all over and holds what its size says, less its rounded edges', () => {
    expect(openEdges(solid)).toEqual([]);
    const block = areaOf(outline) * depth;
    expect(volumeOf(solid)).toBeLessThan(block);
    expect(volumeOf(solid)).toBeGreaterThan(block * 0.85);
  });
});

describe('a frame, run around an outline', () => {
  const outline = roundedOutline(7, 14, 1.3);
  /** A square bar: over its front, down its outside, under its back and up its inside. */
  const BAR: readonly Bead[] = [
    [0.3, 0.4],
    [0, 0.4],
    [0, -0.4],
    [0.3, -0.4],
    [0.3, 0.4],
  ];
  const solid = emptySolid();
  sweep(solid, outline, BAR);

  it('is drawable, closed, and has its inner wall facing the hole', () => {
    drawable(solid);
    expect(openEdges(solid)).toEqual([]);
    const hole = emptySolid();
    cap(hole, outline, 0.3, 0, true);
    const inner = trianglesOf(hole).reduce((sum, { facing }) => sum + Math.hypot(...facing) / 2, 0);
    expect(volumeOf(solid)).toBeCloseTo((areaOf(outline) - inner) * 0.8, 6);
  });

  it('keeps the edges of a square bar hard', () => {
    const strips = stripsOf(BAR);
    expect(strips.map((strip) => strip.map(({ out, up }) => [out + 0, up + 0]))).toEqual([
      [
        [0, 1],
        [0, 1],
      ],
      [
        [1, 0],
        [1, 0],
      ],
      [
        [0, -1],
        [0, -1],
      ],
      [
        [-1, 0],
        [-1, 0],
      ],
    ]);
  });
});

describe('a rounded edge', () => {
  it('runs from the face to the side in one smooth strip, and back again', () => {
    const [front, back] = [fillet(0.1, 0.5, 'front'), fillet(0.1, -0.5, 'back')];
    const rounded = (list: readonly Bead[]) =>
      list.map(([inside, z]) => [+inside.toFixed(9) + 0, +z.toFixed(9)]);
    expect(rounded(front).at(0)).toEqual([0.1, 0.5]);
    expect(rounded(front).at(-1)).toEqual([0, 0.4]);
    expect(rounded(back).at(0)).toEqual([0, -0.4]);
    expect(rounded(back).at(-1)).toEqual([0.1, -0.5]);
    expect(stripsOf([...front, ...back])).toHaveLength(1);
  });
});
