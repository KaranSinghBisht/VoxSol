import {
  BufferGeometry,
  CircleGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  type Material,
} from 'three';
import type { Materials } from './materials';
import { emptySolid, fillet, plate, roundedOutline, sweep, type Bead, type Solid } from './shape';

/** The whole phone, in centimetres, and the size of what shows its picture. */
export const PHONE = { width: 7.1, height: 14.7, depth: 0.82, corner: 1.32 } as const;
export const GLASS = { width: 6.9, height: 14.5, corner: 1.22 } as const;
export const ACTIVE = { width: 6.62, height: 14.22, corner: 1.08 } as const;

const HALF = PHONE.depth / 2;

export function geometryOf(solid: Solid): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(solid.positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(solid.normals, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(solid.uvs, 2));
  geometry.setIndex(solid.indices);
  return geometry;
}

/** A plate of `width` by `height` with soft corners, ready to place. */
export function slab(
  size: { readonly width: number; readonly height: number; readonly corner: number },
  depth: number,
  bevel: number,
  material: Material,
): Mesh {
  const outline = roundedOutline(size.width, size.height, size.corner);
  return new Mesh(geometryOf(plate(outline, depth, bevel)), material);
}

/** The metal rail's cross-section: front lip, outer side, back lip, then the inner wall. */
const RAIL: readonly Bead[] = [
  ...fillet(0.15, HALF, 'front', 8),
  ...fillet(0.15, -HALF, 'back', 8),
  [0.15, -0.35],
  [0.3, -0.35],
  [0.3, 0.31],
  [0.15, 0.31],
  [0.15, HALF],
];

/** The titanium band, its floor, its buttons and what is let into its foot. */
export function buildFrame(materials: Materials): Group {
  const frame = new Group();
  const outline = roundedOutline(PHONE.width, PHONE.height, PHONE.corner, 22);
  const rail = emptySolid();
  sweep(rail, outline, RAIL);
  frame.add(new Mesh(geometryOf(rail), materials.titanium));
  const floor = slab({ width: 6.52, height: 14.12, corner: 1.05 }, 0.05, 0.01, materials.steel);
  floor.position.z = -0.3;
  frame.add(floor, strips(materials.plastic), ...buttons(materials.titanium), foot(materials));
  return frame;
}

/** The plastic lines that let a phone's radio through its metal. */
function strips(material: Material): Mesh {
  const solid = emptySolid();
  const skin = RAIL.slice(0, 18).map(([inside, z]) => [inside - 0.004, z * 1.004] as const);
  const [right, top] = [PHONE.width / 2, PHONE.height / 2];
  const across = 0.085;
  for (const side of [1, -1]) {
    for (const y of [5.45, -5.45]) {
      const ends = [y - across / 2, y + across / 2].map((at) => ({
        x: side * right,
        y: side * at,
        nx: side,
        ny: 0,
      }));
      sweep(solid, side === 1 ? ends : ends.reverse().map((e) => ({ ...e, y: -e.y })), skin, false);
    }
    const x = -2.35;
    const ends = [x + across / 2, x - across / 2].map((at) => ({
      x: side * at,
      y: side * top,
      nx: 0,
      ny: side,
    }));
    sweep(solid, ends, skin, false);
  }
  return new Mesh(geometryOf(solid), material);
}

/** Side buttons: a long one on the right, three on the left. */
function buttons(material: Material): readonly Mesh[] {
  const places = [
    [1, 2.35, 2],
    [-1, 4.5, 0.62],
    [-1, 3.05, 1.12],
    [-1, 1.65, 1.12],
  ] as const;
  return places.map(([side, y, height]) => {
    const button = slab({ width: 0.3, height, corner: 0.145 }, 0.2, 0.05, material);
    button.rotation.y = (side * Math.PI) / 2;
    button.position.set(side * (PHONE.width / 2 - 0.05), y, 0);
    return button;
  });
}

/** The socket in the phone's foot, and the holes of the speaker and the microphone beside it. */
function foot(materials: Materials): Group {
  const group = new Group();
  group.position.y = -PHONE.height / 2;
  group.rotation.x = Math.PI / 2;
  const socket = slab({ width: 0.92, height: 0.33, corner: 0.16 }, 0.01, 0.002, materials.black);
  const tongue = slab({ width: 0.62, height: 0.07, corner: 0.03 }, 0.016, 0.002, materials.plastic);
  group.add(socket, tongue);
  const hole = new CircleGeometry(0.066, 20);
  for (const side of [1, -1]) {
    for (let index = 0; index < 5; index += 1) {
      const dot = new Mesh(hole, materials.black);
      dot.position.set(side * (0.98 + index * 0.235), 0, 0.006);
      group.add(dot);
    }
  }
  return group;
}
