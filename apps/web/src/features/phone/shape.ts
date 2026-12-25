/**
 * The phone's solids, worked out rather than downloaded. Every part is an
 * outline (a rectangle with soft corners) and a profile: the profile is
 * carried around the outline, as a moulding is run around a frame. Lengths
 * are in centimetres.
 */

/** A point on an outline and which way is out of it there. */
export interface Rim {
  readonly x: number;
  readonly y: number;
  readonly nx: number;
  readonly ny: number;
}

/** How square the corners are: 2 is a circle's arc; a little more meets the sides without a seam. */
const SQUARENESS = 2.5;

/**
 * A rectangle with soft corners, anticlockwise from its right side. The
 * corner curves are superellipses, so their bend starts gently: a plain arc
 * shows as a kink in the reflection that runs round the metal.
 */
export function roundedOutline(
  width: number,
  height: number,
  radius: number,
  steps = 14,
): readonly Rim[] {
  const corner = Array.from({ length: steps + 1 }, (_, step) => {
    const angle = (step / steps) * (Math.PI / 2);
    const [cos, sin] = [Math.max(Math.cos(angle), 0), Math.max(Math.sin(angle), 0)];
    const power = 2 / SQUARENESS;
    const [nx, ny] = [cos ** (2 - power), sin ** (2 - power)];
    const length = Math.hypot(nx, ny);
    return {
      x: radius * cos ** power,
      y: radius * sin ** power,
      nx: nx / length,
      ny: ny / length,
    };
  });
  const [right, top] = [width / 2 - radius, height / 2 - radius];
  const centres = [
    [right, top],
    [-right, top],
    [-right, -top],
    [right, -top],
  ] as const;
  return centres.flatMap(([cx, cy], quarter) =>
    corner.map((rim) => {
      const out = quarterTurn(rim.nx, rim.ny, quarter);
      const at = quarterTurn(rim.x, rim.y, quarter);
      return { x: cx + at[0], y: cy + at[1], nx: out[0], ny: out[1] };
    }),
  );
}

function quarterTurn(x: number, y: number, quarters: number): readonly [number, number] {
  if (quarters === 1) return [-y, x];
  if (quarters === 2) return [-x, -y];
  return quarters === 3 ? [y, -x] : [x, y];
}

/** A point of a profile: how far inside the outline it is, and its height. */
export type Bead = readonly [inside: number, z: number];

interface Facing {
  readonly inside: number;
  readonly z: number;
  /** The normal: outwards from the outline, and up. */
  readonly out: number;
  readonly up: number;
}

/** Corners of a profile sharper than this keep a hard edge; softer ones are smoothed. */
const CREASE = Math.cos((40 * Math.PI) / 180);

/**
 * Splits a profile into smooth strips with their normals. It runs from the
 * front face round the outside to the back, so its right hand is the
 * outside.
 */
export function stripsOf(beads: readonly Bead[]): readonly (readonly Facing[])[] {
  const normals = beads.slice(1).map((bead, index) => {
    const from = beads[index] ?? bead;
    const [inwards, up] = [bead[0] - from[0], bead[1] - from[1]];
    const length = Math.hypot(inwards, up) || 1;
    return { out: -up / length, up: -inwards / length };
  });
  const strips: Facing[][] = [];
  let strip: Facing[] = [];
  beads.forEach(([inside, z], index) => {
    const [before, after] = [normals[index - 1], normals[index]];
    if (before === undefined || after === undefined) {
      const only = before ?? after ?? { out: 1, up: 0 };
      strip.push({ inside, z, ...only });
      return;
    }
    if (before.out * after.out + before.up * after.up > CREASE) {
      const [out, up] = [before.out + after.out, before.up + after.up];
      const length = Math.hypot(out, up);
      strip.push({ inside, z, out: out / length, up: up / length });
      return;
    }
    strips.push([...strip, { inside, z, ...before }]);
    strip = [{ inside, z, ...after }];
  });
  strips.push(strip);
  return strips;
}

/** A solid being built: flat lists, as the graphics card wants them. */
export interface Solid {
  readonly positions: number[];
  readonly normals: number[];
  readonly uvs: number[];
  readonly indices: number[];
}

export const emptySolid = (): Solid => ({ positions: [], normals: [], uvs: [], indices: [] });

/**
 * Carries a profile around an outline and adds the surface to `solid`. An
 * open outline is a stretch of one, such as a strip across the phone's side.
 */
export function sweep(
  solid: Solid,
  outline: readonly Rim[],
  beads: readonly Bead[],
  closed = true,
): void {
  const lengths = lengthsAlong(outline);
  for (const strip of stripsOf(beads)) {
    const first = solid.positions.length / 3;
    const around = outline.length + (closed ? 1 : 0);
    strip.forEach((facing, row) => {
      for (let step = 0; step < around; step += 1) {
        const rim = outline[step % outline.length];
        if (rim === undefined) continue;
        solid.positions.push(
          rim.x - rim.nx * facing.inside,
          rim.y - rim.ny * facing.inside,
          facing.z,
        );
        solid.normals.push(rim.nx * facing.out, rim.ny * facing.out, facing.up);
        solid.uvs.push(lengths[step] ?? 0, facing.z);
      }
      if (row === 0) return;
      for (let step = 0; step < around - 1; step += 1) {
        const [upper, lower] = [first + (row - 1) * around + step, first + row * around + step];
        solid.indices.push(upper, lower, upper + 1, upper + 1, lower, lower + 1);
      }
    });
  }
}

function lengthsAlong(outline: readonly Rim[]): readonly number[] {
  const lengths = [0];
  outline.forEach((rim, index) => {
    const next = outline[(index + 1) % outline.length] ?? rim;
    lengths.push((lengths[index] ?? 0) + Math.hypot(next.x - rim.x, next.y - rim.y));
  });
  return lengths;
}

/** Fills an outline flat at height `z`, facing up or down, with the picture spread across it. */
export function cap(
  solid: Solid,
  outline: readonly Rim[],
  inside: number,
  z: number,
  up: boolean,
): void {
  const first = solid.positions.length / 3;
  const points = outline.map((rim) => [rim.x - rim.nx * inside, rim.y - rim.ny * inside] as const);
  const width = 2 * Math.max(...points.map(([x]) => x));
  const height = 2 * Math.max(...points.map(([, y]) => y));
  for (const [x, y] of [[0, 0] as const, ...points]) {
    solid.positions.push(x, y, z);
    solid.normals.push(0, 0, up ? 1 : -1);
    solid.uvs.push(x / width + 0.5, y / height + 0.5);
  }
  points.forEach((_, index) => {
    const [here, next] = [first + 1 + index, first + 1 + ((index + 1) % points.length)];
    if (up) solid.indices.push(first, here, next);
    else solid.indices.push(first, next, here);
  });
}

/** A quarter circle of a profile, from flat (on the face) to upright (on the side) or back. */
export function fillet(radius: number, z: number, side: 'front' | 'back', steps = 5): Bead[] {
  return Array.from({ length: steps + 1 }, (_, step) => {
    const angle = ((side === 'front' ? step : steps - step) / steps) * (Math.PI / 2);
    const drop = radius * (1 - Math.cos(angle));
    return [radius * (1 - Math.sin(angle)), side === 'front' ? z - drop : z + drop] as const;
  });
}

/** A plate with rounded edges, centred on nothing: its front face at `depth / 2`. */
export function plate(outline: readonly Rim[], depth: number, bevel: number): Solid {
  const solid = emptySolid();
  cap(solid, outline, bevel, depth / 2, true);
  sweep(solid, outline, [
    ...fillet(bevel, depth / 2, 'front'),
    ...fillet(bevel, -depth / 2, 'back'),
  ]);
  cap(solid, outline, bevel, -depth / 2, false);
  return solid;
}
