import {
  type CanvasTexture,
  CircleGeometry,
  ConstantAlphaFactor,
  CustomBlending,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  OneFactor,
  OneMinusConstantAlphaFactor,
  TorusGeometry,
} from 'three';
import { ACTIVE, GLASS, geometryOf, slab } from './body';
import { picture, screenMaterial, type Materials } from './materials';
import { cap, emptySolid, roundedOutline } from './shape';
import { drawWord } from './tray-art';

/** Clear glass over the screen. It adds its reflections to what is under it and hides nothing. */
export function buildGlass(materials: Materials): { group: Group; gleam: MeshPhysicalMaterial } {
  const glass = new Group();
  const pane = slab(GLASS, 0.07, 0.03, materials.clear);
  pane.position.z = 0.37;
  const face = emptySolid();
  cap(face, roundedOutline(GLASS.width, GLASS.height, GLASS.corner), 0.03, 0.4055, true);
  const gleam = new MeshPhysicalMaterial({
    color: '#000000',
    roughness: 0.05,
    specularIntensity: 0.42,
    transparent: true,
    depthWrite: false,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneFactor,
    // The page behind the picture must not turn black under a reflection.
    // Its cover grows a little too: Safari shows light without any cover as pink.
    blendSrcAlpha: ConstantAlphaFactor,
    blendDstAlpha: OneMinusConstantAlphaFactor,
    blendAlpha: 0.1,
  });
  glass.add(pane, new Mesh(geometryOf(face), gleam));
  return { group: glass, gleam };
}

/** The display: a thin black panel, the lit picture on it, and the pill for its camera. */
export function buildDisplay(materials: Materials, screen: CanvasTexture): Group {
  const display = new Group();
  const panel = slab(GLASS, 0.08, 0.012, materials.gloss);
  panel.position.z = 0.29;
  const lit = emptySolid();
  cap(lit, roundedOutline(ACTIVE.width, ACTIVE.height, ACTIVE.corner), 0, 0.332, true);
  const pill = slab(
    { width: 2.06, height: 0.6, corner: 0.295 },
    0.004,
    0.001,
    new MeshBasicMaterial({ color: '#000000' }),
  );
  pill.position.set(0, ACTIVE.height / 2 - 0.5, 0.336);
  const lens = new Mesh(new CircleGeometry(0.12, 28), new MeshBasicMaterial({ color: '#10151c' }));
  lens.position.set(0.7, ACTIVE.height / 2 - 0.5, 0.34);
  display.add(panel, new Mesh(geometryOf(lit), screenMaterial(screen)), pill, lens);
  return display;
}

/** The battery and the foot's parts, which leave when the tray is looked at alone. */
export function buildPower(materials: Materials, face: string, sharpness: number): Group {
  const power = new Group();
  power.add(battery(materials, face, sharpness), ...footParts(materials));
  return power;
}

function battery(materials: Materials, face: string, sharpness: number): Group {
  const group = new Group();
  const size = { width: 6.2, height: 5.7, corner: 0.3 };
  const top = emptySolid();
  cap(top, roundedOutline(2.6, 0.8, 0.05), 0, 0.2005, true);
  const label = new MeshStandardMaterial({
    map: picture(drawWord('VOXSOL', { width: 2.6, height: 0.8 }, '#0c0d0d', face), sharpness),
    roughness: 0.46,
    metalness: 0.2,
  });
  group.add(slab(size, 0.4, 0.1, materials.pouch), new Mesh(geometryOf(top), label));
  group.position.set(0, -2.85, -0.04);
  return group;
}

/** The loudspeaker and the motor that taps the hand, side by side in the foot. */
function footParts(materials: Materials): readonly Mesh[] {
  const speaker = slab({ width: 2.7, height: 0.98, corner: 0.16 }, 0.34, 0.05, materials.graphite);
  speaker.position.set(-1.72, -6.35, -0.06);
  const motor = slab({ width: 3.2, height: 0.98, corner: 0.12 }, 0.34, 0.04, materials.steel);
  motor.position.set(1.48, -6.35, -0.06);
  return [speaker, motor];
}

/** The back: matt graphite, the camera bar, VoxSol's dotted wave, and the charging coil inside. */
export function buildBack(materials: Materials): { group: Group; mark: InstancedMesh } {
  const group = new Group();
  const sheet = slab(GLASS, 0.08, 0.035, materials.graphite);
  sheet.position.z = -0.38;
  group.add(sheet, cameraBar(materials));
  for (let turn = 0; turn < 9; turn += 1) {
    const ring = new Mesh(new TorusGeometry(1.45 + turn * 0.1, 0.036, 8, 90), materials.copper);
    ring.position.set(0, -0.4, -0.32);
    group.add(ring);
  }
  const mark = waveMark();
  group.add(mark);
  return { group, mark };
}

function cameraBar(materials: Materials): Group {
  const bar = new Group();
  bar.add(slab({ width: 5.7, height: 1.95, corner: 0.94 }, 0.2, 0.06, materials.titanium));
  for (const x of [-1.75, 0.05]) {
    const rim = new Mesh(new CylinderGeometry(0.74, 0.76, 0.14, 56), materials.steel);
    const pane = new Mesh(new CylinderGeometry(0.67, 0.67, 0.15, 56), materials.gloss);
    const iris = new Mesh(new TorusGeometry(0.32, 0.045, 10, 48), materials.graphite);
    for (const part of [rim, pane]) part.rotation.x = Math.PI / 2;
    rim.position.set(x, 0, -0.13);
    pane.position.set(x, 0, -0.135);
    iris.position.set(x, 0, -0.205);
    bar.add(rim, pane, iris);
  }
  const lamp = new Mesh(new CylinderGeometry(0.24, 0.24, 0.05, 32), materials.plastic);
  lamp.rotation.x = Math.PI / 2;
  lamp.position.set(1.75, 0, -0.1);
  bar.add(lamp);
  bar.position.set(0, 5.35, -0.47);
  return bar;
}

const MARK_DOTS = 23;

/** The logo's dotted wave, let into the back. It takes the country's colours (stage.ts). */
function waveMark(): InstancedMesh {
  const dots = new InstancedMesh(
    new CircleGeometry(0.082, 22),
    new MeshBasicMaterial({ toneMapped: false }),
    MARK_DOTS,
  );
  const place = new Matrix4();
  for (let index = 0; index < MARK_DOTS; index += 1) {
    const along = index / (MARK_DOTS - 1);
    // Seen from behind, so left and right change places.
    place.makeRotationY(Math.PI);
    place.setPosition((0.5 - along) * 4.2, 0.6 * Math.sin(along * Math.PI * 4), -0.4215);
    dots.setMatrixAt(index, place);
  }
  return dots;
}
