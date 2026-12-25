import {
  Color,
  ExtrudeGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Path,
  Shape,
  SphereGeometry,
  Vector2,
} from 'three';
import { geometryOf, slab } from './body';
import { picture, type Materials } from './materials';
import { cap, emptySolid, roundedOutline } from './shape';
import type { Trio } from './studio';
import { drawWord } from './tray-art';
import {
  COINS,
  FEE,
  limitDots,
  TRAY,
  wayDots,
  WELLS,
  type ThingName,
  type Well,
} from './tray-plan';
import {
  buildAiKey,
  buildCoin,
  buildPasskey,
  buildSlip,
  buildVoiceBall,
  type VoiceBall,
} from './tray-things';

/** How a moment changes what is in the tray. */
export interface TrayMoment {
  /** How far the things have risen out of their places, 0 to 1. */
  readonly lifted: number;
  /** How far the phone is apart: closed, there is no room for the voice's ball. */
  readonly apart: number;
  readonly seconds: number;
  readonly voice: number;
}

export interface Tray {
  readonly group: Group;
  readonly things: Readonly<Record<ThingName, Group>>;
  readonly move: (moment: TrayMoment) => void;
  readonly colour: (colours: Trio) => void;
}

/** A thing in its place, and how it hangs over it. */
interface Resting {
  readonly group: Group;
  readonly rest: number;
  /** How far it rises, in centimetres. */
  readonly rise: number;
  /** How far it leans to and fro in the air, in radians. */
  readonly sway: number;
}

/** The wells' floor and the tray's face, from the middle of the tray's own depth. */
const FLOOR = -TRAY.depth / 2;
const FACE = TRAY.depth / 2;
const GROUND = '#0e100f';

export function buildTray(materials: Materials, face: string, sharpness: number): Tray {
  const group = new Group();
  const ball = buildVoiceBall(materials);
  const things = {
    passkey: buildPasskey(materials, sharpness),
    ai: buildAiKey(materials),
    voice: ball.group,
    check: buildSlip(face, sharpness),
  };
  const resting = [
    put(things.passkey, WELLS.passkey, 0.09, 0.62, 0.05),
    put(things.ai, WELLS.ai, 0.05, 0.62, 0.09),
    put(things.voice, WELLS.voice, 0.3, 0.42, 0),
    put(things.check, WELLS.check, 0.03, 0.5, 0.035),
    ...COINS.map((coin) => put(buildCoin(coin.symbol, sharpness), coin, 0.07, 0.4, 0.3)),
  ];
  const ways = buildWays();
  group.add(plate(), floor(), limitRing(), feeName(face, sharpness), ways.dots);
  group.add(...resting.map((thing) => thing.group));
  return {
    group,
    things,
    move: (moment) => {
      hang(resting, ball, moment);
      ways.run(moment.seconds);
    },
    colour: ways.colour,
  };
}

function put(group: Group, well: Well, above: number, rise: number, sway: number): Resting {
  group.position.set(well.x, well.y, FLOOR + above);
  return { group, rest: FLOOR + above, rise, sway };
}

/** Lifts the things out of their places, each rising and leaning a little out of step. */
function hang(resting: readonly Resting[], ball: VoiceBall, moment: TrayMoment): void {
  const { lifted, apart, seconds, voice } = moment;
  resting.forEach(({ group, rest, rise, sway }, index) => {
    const float = Math.sin(seconds * 1.1 + index * 1.3) * 0.045;
    group.position.z = rest + (rise + float) * lifted;
    group.rotation.y = Math.sin(seconds * 0.8 + index * 0.9) * sway * lifted;
  });
  ball.group.scale.setScalar(Math.min(1, 0.2 + apart * 1.6));
  ball.ripple(seconds, voice);
}

/** The tray's body: a plate with every place cut out of it. */
function plate(): Mesh {
  const outline = roundedOutline(TRAY.width, TRAY.height, TRAY.corner);
  const shape = new Shape(outline.map(({ x, y }) => new Vector2(x, y)));
  shape.holes = [...Object.values(WELLS), ...COINS, FEE].map(cutOf);
  const bevel = 0.03;
  const geometry = new ExtrudeGeometry(shape, {
    depth: TRAY.depth - bevel * 2,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: 3,
    curveSegments: 36,
  });
  geometry.translate(0, 0, FLOOR + bevel);
  return new Mesh(
    geometry,
    new MeshStandardMaterial({ color: GROUND, roughness: 0.62, metalness: 0 }),
  );
}

function cutOf({ x, y, width, height, corner }: Well): Path {
  const cut = new Path();
  if (corner * 2 === width && width === height) {
    cut.absarc(x, y, corner, 0, Math.PI * 2, true);
    return cut;
  }
  const points = roundedOutline(width, height, corner).map(
    (rim) => new Vector2(rim.x + x, rim.y + y),
  );
  return cut.setFromPoints(points.reverse());
}

function floor(): Mesh {
  const size = { width: TRAY.width - 0.1, height: TRAY.height - 0.1, corner: TRAY.corner };
  const base = slab(
    size,
    0.03,
    0.005,
    new MeshStandardMaterial({ color: '#070808', roughness: 0.9 }),
  );
  base.position.z = FLOOR - 0.012;
  return base;
}

/** The limit round the AI's key: full dots as far as it may go, faint ones past that. */
function limitRing(): Group {
  const ring = new Group();
  const all = limitDots();
  for (const within of [true, false]) {
    const some = all.filter((dot) => dot.within === within);
    const dots = new InstancedMesh(
      new SphereGeometry(within ? 0.05 : 0.032, 12, 8),
      new MeshStandardMaterial({ color: within ? '#f1f2f1' : '#6d7572', roughness: 0.4 }),
      some.length,
    );
    const place = new Matrix4();
    some.forEach(({ x, y }, index) => {
      dots.setMatrixAt(index, place.makeTranslation(x, y, FACE));
    });
    ring.add(dots);
  }
  return ring;
}

/** The empty place's name, printed above it. */
function feeName(face: string, sharpness: number): Mesh {
  const size = { width: 0.9, height: 0.3 };
  const flat = emptySolid();
  cap(flat, roundedOutline(size.width, size.height, 0.05), 0, FACE + 0.002, true);
  const print = new MeshStandardMaterial({
    map: picture(drawWord('FEE', size, GROUND, face), sharpness),
    roughness: 0.62,
    metalness: 0,
  });
  const name = new Mesh(geometryOf(flat), print);
  name.position.set(FEE.x, FEE.y + FEE.height / 2 + 0.24, 0);
  return name;
}

/** The payment runs along the ways in this many seconds, then waits before the next. */
const RUN = 3.4;
const WAIT = 1.6;

/** The dotted ways to the check and on to the coins. A pulse runs along them. */
function buildWays() {
  const places = wayDots();
  const dots = new InstancedMesh(
    new SphereGeometry(0.044, 10, 8),
    new MeshBasicMaterial({ toneMapped: false }),
    places.length,
  );
  const place = new Matrix4();
  const run = (seconds: number) => {
    const head = ((seconds % (RUN + WAIT)) / RUN) * 3.6 - 0.3;
    places.forEach(({ x, y, along }, index) => {
      const near = Math.max(0, 1 - Math.abs(head - along) / 0.42);
      const size = 1 + near * 0.75;
      place.makeScale(size, size, size).setPosition(x, y, FACE + 0.005);
      dots.setMatrixAt(index, place);
    });
    dots.instanceMatrix.needsUpdate = true;
  };
  run(0);
  const colour = (colours: Trio) => {
    const paints = colours.map((name) => new Color(name));
    places.forEach(({ turn }, index) => {
      dots.setColorAt(index, paints[turn] ?? new Color());
    });
    if (dots.instanceColor !== null) dots.instanceColor.needsUpdate = true;
  };
  return { dots, run, colour };
}
