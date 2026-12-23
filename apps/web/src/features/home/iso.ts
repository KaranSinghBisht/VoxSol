/**
 * Isometric drawing for the landing page's line illustrations. Three axes:
 * x runs right and down, y runs left and down, z runs straight up. A flat
 * shape drawn in its own (u, v) coordinates, u to the right and v down, is
 * laid onto a face of the scene with one SVG transform.
 */

const COS = Math.cos(Math.PI / 6);
const SIN = 0.5;

export type Point = readonly [number, number];

export interface Scene {
  /** Where the origin (0, 0, 0) lands on the page. */
  readonly ox: number;
  readonly oy: number;
}

export function point(scene: Scene, x: number, y: number, z: number): Point {
  return [scene.ox + (x - y) * COS, scene.oy + (x + y) * SIN - z];
}

function matrix(a: number, b: number, c: number, d: number, at: Point): string {
  const round = (value: number) => Number(value.toFixed(3));
  return `matrix(${[a, b, c, d, at[0], at[1]].map(round).join(' ')})`;
}

/** A face that looks left and down (u along x, v down along z), its corner at (x, y, z). */
export function frontFace(scene: Scene, x: number, y: number, z: number): string {
  return matrix(COS, SIN, 0, 1, point(scene, x, y, z));
}

/** A face that looks right and down (u against y, v down along z). */
export function sideFace(scene: Scene, x: number, y: number, z: number): string {
  return matrix(COS, -SIN, 0, 1, point(scene, x, y, z));
}

/** A face that looks up (u along x, v along y). */
export function topFace(scene: Scene, x: number, y: number, z: number): string {
  return matrix(COS, SIN, -COS, SIN, point(scene, x, y, z));
}

export interface Box {
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
}

/** The twelve edges of a box, as line segments on the page. */
export function boxEdges(scene: Scene, { min, max }: Box): readonly (readonly [Point, Point])[] {
  const corner = (i: number): Point =>
    point(scene, i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]);
  const edges: (readonly [Point, Point])[] = [];
  for (let i = 0; i < 8; i += 1) {
    for (const bit of [1, 2, 4]) {
      if ((i & bit) === 0) edges.push([corner(i), corner(i | bit)]);
    }
  }
  return edges;
}

/** A flat circle of radius r, centred on (x, y, z), seen from above: its ellipse's semi-axes. */
export function disc(scene: Scene, x: number, y: number, z: number, r: number) {
  const [cx, cy] = point(scene, x, y, z);
  return { cx, cy, rx: r * COS * Math.SQRT2, ry: r * SIN * Math.SQRT2 };
}
