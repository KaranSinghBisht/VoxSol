import type { TokenSymbol } from '@voxsol/intents/tokens';
import {
  CircleGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  InstancedMesh,
  type Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Path,
  Shape,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from 'three';
import { TOKEN_GROUND } from '@/ui/token-paths';
import { geometryOf, slab } from './body';
import { picture, type Materials } from './materials';
import { ORANGE } from './screen-brush';
import { cap, emptySolid, roundedOutline } from './shape';
import { drawCoin, drawFingerprint, drawSlip } from './tray-art';

/** How the keys lie across their wells, bow up. */
const LEAN = (-42 * Math.PI) / 180;

/** A key lying flat, its bow at the origin and its blade to the right. */
function keyShape(hole: boolean): Shape {
  const [bow, half, tip] = [0.62, 0.15, 2.28];
  const neck = Math.asin(half / bow);
  const key = new Shape();
  key.absarc(0, 0, bow, neck, Math.PI * 2 - neck, false);
  const teeth = [
    [1.42, -half],
    [1.42, -0.46],
    [1.62, -0.46],
    [1.62, -0.3],
    [1.78, -0.3],
    [1.78, -0.52],
    [2.02, -0.52],
    [2.02, -half],
    [tip - 0.1, -half],
    [tip, 0],
    [tip - 0.1, half],
  ] as const;
  for (const [x, y] of teeth) key.lineTo(x, y);
  key.closePath();
  if (hole) {
    const eye = new Path();
    eye.absarc(-0.12, 0, 0.27, 0, Math.PI * 2, true);
    key.holes.push(eye);
  }
  return key;
}

function cutKey(hole: boolean, material: Material): Mesh {
  const geometry = new ExtrudeGeometry(keyShape(hole), {
    depth: 0.1,
    bevelThickness: 0.035,
    bevelSize: 0.035,
    bevelOffset: -0.035,
    bevelSegments: 3,
    curveSegments: 40,
  });
  geometry.translate(0, 0, -0.05);
  return new Mesh(geometry, material);
}

/** The passkey: a gold key with a fingerprint cut into its bow. */
export function buildPasskey(materials: Materials, sharpness: number): Group {
  const key = cutKey(false, materials.gold);
  key.rotation.z = LEAN;
  const flat = emptySolid();
  cap(flat, roundedOutline(1.12, 1.12, 0.56, 24), 0, 0.0865, true);
  const map = picture(drawFingerprint(), sharpness);
  // The print stays upright, whichever way the key leans.
  const print = new Mesh(
    geometryOf(flat),
    new MeshStandardMaterial({ map, metalness: 1, roughness: 0.34 }),
  );
  const both = new Group();
  both.add(key, print);
  both.position.set(-0.62, 0.56, 0);
  const passkey = new Group();
  passkey.add(both);
  return passkey;
}

/** The AI's own key: smaller, plain, and in another metal, so it is not taken for the passkey. */
export function buildAiKey(materials: Materials): Group {
  const key = new Group();
  const cut = cutKey(true, materials.steel);
  cut.scale.setScalar(0.52);
  cut.rotation.z = LEAN;
  cut.position.set(-0.32, 0.29, 0);
  key.add(cut);
  return key;
}

export interface VoiceBall {
  readonly group: Group;
  /** Sets its ripple. `voice` is how much something on the page is speaking, 0 to 1. */
  readonly ripple: (seconds: number, voice: number) => void;
}

const BALL = { radius: 0.5, dots: 300 } as const;

/** The voice: the wallet's orange ball of dots. */
export function buildVoiceBall(materials: Materials): VoiceBall {
  const group = new Group();
  group.add(new Mesh(new SphereGeometry(BALL.radius * 0.84, 32, 20), materials.black));
  const dots = new InstancedMesh(
    new SphereGeometry(0.03, 8, 6),
    new MeshBasicMaterial({ color: ORANGE, toneMapped: false }),
    BALL.dots,
  );
  group.add(dots);
  // Turning by the golden angle spreads points over a ball evenly.
  const places = Array.from({ length: BALL.dots }, (_, index) => {
    const height = 1 - (2 * (index + 0.5)) / BALL.dots;
    const around = index * Math.PI * (3 - Math.sqrt(5));
    const out = Math.sqrt(1 - height * height);
    return new Vector3(out * Math.cos(around), height, out * Math.sin(around));
  });
  const [place, point] = [new Matrix4(), new Vector3()];
  const ripple = (seconds: number, voice: number) => {
    places.forEach((direction, index) => {
      const wave =
        Math.sin(direction.y * 6 - seconds * 2.6) * Math.cos(direction.x * 4 + seconds * 1.4);
      point.copy(direction).multiplyScalar(BALL.radius * (1 + wave * (0.045 + 0.11 * voice)));
      dots.setMatrixAt(index, place.makeScale(1 + wave * 0.5, 1 + wave * 0.5, 1 + wave * 0.5));
      dots.setMatrixAt(index, place.setPosition(point));
    });
    dots.instanceMatrix.needsUpdate = true;
  };
  ripple(0, 0);
  return { group, ripple };
}

/** The check: a slip of paper with what is sent on it. */
export function buildSlip(face: string, sharpness: number): Group {
  const slip = new Group();
  const size = { width: 3.38, height: 0.98, corner: 0.12 };
  const paper = new MeshStandardMaterial({ color: '#f1f1ee', roughness: 0.72 });
  const printed = new MeshStandardMaterial({
    map: picture(drawSlip(size.width, size.height, face), sharpness),
    roughness: 0.72,
  });
  const top = emptySolid();
  cap(top, roundedOutline(size.width, size.height, size.corner), 0.008, 0.0265, true);
  slip.add(slab(size, 0.05, 0.008, paper), new Mesh(geometryOf(top), printed));
  return slip;
}

/** A coin with a token's own logo on its face and a raised rim. */
export function buildCoin(symbol: TokenSymbol, sharpness: number): Group {
  const coin = new Group();
  const [radius, depth] = [0.49, 0.13];
  const edge = new MeshPhysicalMaterial({
    color: symbol === 'SOL' ? '#3a3f3d' : TOKEN_GROUND[symbol],
    metalness: 0.75,
    roughness: 0.3,
    clearcoat: 0.6,
  });
  const face = new MeshPhysicalMaterial({
    map: picture(drawCoin(symbol), sharpness),
    metalness: 0.1,
    roughness: 0.5,
    clearcoat: 0.35,
    clearcoatRoughness: 0.3,
  });
  const body = new Mesh(new CylinderGeometry(radius, radius, depth, 64), edge);
  body.rotation.x = Math.PI / 2;
  const front = new Mesh(new CircleGeometry(radius - 0.02, 64), face);
  front.position.z = depth / 2 + 0.002;
  const rim = new Mesh(new TorusGeometry(radius - 0.012, 0.026, 10, 72), edge);
  rim.position.z = depth / 2 - 0.004;
  coin.add(body, front, rim);
  return coin;
}
