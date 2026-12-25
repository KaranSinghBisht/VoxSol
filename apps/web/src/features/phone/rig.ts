import {
  Color,
  Group,
  Object3D,
  type CanvasTexture,
  type InstancedMesh,
  type Vector3,
} from 'three';
import { buildFrame, PHONE } from './body';
import { buildBack, buildDisplay, buildGlass, buildPower } from './layers';
import { createMaterials, type Materials } from './materials';
import type { Pose } from './pose';
import { ramp } from './screen-view';
import type { Trio } from './studio';
import { buildTray, type Tray } from './tray';
import { FEE } from './tray-plan';

/** The places a line can point at. */
export type AnchorName =
  | 'middle'
  | 'amount'
  | 'person'
  | 'approve'
  | 'glass'
  | 'display'
  | 'tray'
  | 'frame'
  | 'back'
  | 'passkey'
  | 'ai'
  | 'fee';

export interface Rig {
  readonly root: Group;
  readonly pose: (pose: Pose) => void;
  readonly colour: (colours: Trio) => void;
  /** Moves what is in the tray, while it can be seen. */
  readonly live: (pose: Pose, seconds: number, voice: number) => void;
  /** Where an anchor is now, in the scene. */
  readonly find: (name: AnchorName, into: Vector3) => Vector3;
}

const radians = (degrees: number): number => (degrees * Math.PI) / 180;

/** How far each layer moves when the phone is apart, in centimetres, front to back. */
const SPREAD = { glass: 7.6, display: 4.7, tray: 1.2, frame: -2.4, back: -5.6 } as const;
/** How much further the others go to leave the tray alone, shrinking out of sight as they do. */
const LEAVE = 16;

/** They are gone by this much of the way to the bare tray. */
const GONE = 0.6;

/** The phone put together, and the one place that moves its parts. */
export function createRig(screen: CanvasTexture, face: string, sharpness: number): Rig {
  const materials = createMaterials();
  const { tray, power, inside } = buildInside(materials, face, sharpness);
  const back = buildBack(materials);
  const glass = buildGlass(materials);
  const layers = {
    glass: glass.group,
    display: buildDisplay(materials, screen),
    tray: inside,
    frame: buildFrame(materials),
    back: back.group,
  };
  const root = new Group();
  root.add(...Object.values(layers));
  castShadows(layers);
  const anchors = placeAnchors(layers, tray.things);
  let painted = '';
  return {
    root,
    pose: (pose) => {
      const apart = pose.dots > 0 ? ramp(pose.apart, 0.4, 1) : pose.apart;
      root.rotation.set(radians(pose.tip), radians(pose.turn), radians(pose.lean), 'XYZ');
      // Closed, the tray is behind the screen, and its ball would not fit there.
      tray.group.visible = pose.apart > 0;
      const left = 1 - 0.999 * ramp(pose.bare, 0.4, GONE);
      for (const name of Object.keys(SPREAD) as (keyof typeof SPREAD)[]) {
        const away = name === 'tray' ? 0 : Math.sign(SPREAD[name]) * LEAVE * pose.bare;
        layers[name].position.z = SPREAD[name] * apart + away;
        layers[name].scale.setScalar(name === 'tray' ? 1 : left);
        layers[name].visible = name === 'tray' || pose.bare < GONE;
      }
      // Closed, the pane is all but unseen; apart, it has to show as glass.
      glass.gleam.specularIntensity = (0.42 + 0.12 * pose.night) * (1 - 0.85 * ramp(apart, 0, 0.3));
      materials.clear.opacity = 0.02 + 0.1 * apart;
      power.position.y = -LEAVE * 0.8 * pose.bare;
      power.scale.setScalar(left);
      power.visible = pose.bare < GONE;
    },
    colour: (colours) => {
      if (colours.join() === painted) return;
      painted = colours.join();
      paintMark(back.mark, colours);
      tray.colour(colours);
    },
    live: ({ apart, lifted }, seconds, voice) => {
      if (apart > 0) tray.move({ apart, lifted, seconds, voice });
    },
    find: (name, into) => (anchors.get(name) ?? root).getWorldPosition(into),
  };
}

/** What is between the display and the metal floor: the tray at the head, the battery and the foot. */
function buildInside(materials: Materials, face: string, sharpness: number) {
  const tray = buildTray(materials, face, sharpness);
  tray.group.position.set(0, 3.55, -0.12);
  const power = buildPower(materials, face, sharpness);
  const inside = new Group();
  inside.add(tray.group, power);
  return { tray, power, inside };
}

/** Every solid part shades the ones behind it; the clear glass and the lit screen do not. */
function castShadows(layers: Readonly<Record<keyof typeof SPREAD, Group>>): void {
  for (const [name, layer] of Object.entries(layers)) {
    layer.traverse((part) => {
      part.castShadow = name !== 'glass';
      part.receiveShadow = name !== 'glass';
    });
  }
}

function placeAnchors(
  layers: Readonly<Record<keyof typeof SPREAD, Group>>,
  things: Tray['things'],
): ReadonlyMap<AnchorName, Object3D> {
  const anchors = new Map<AnchorName, Object3D>();
  const put = (name: AnchorName, on: Object3D, x: number, y: number, z: number) => {
    const point = new Object3D();
    point.position.set(x, y, z);
    on.add(point);
    anchors.set(name, point);
  };
  const [right, head] = [PHONE.width / 2, PHONE.height / 2];
  put('middle', layers.tray, 0, 3.55, 0);
  put('amount', layers.display, right - 1.0, 3.05, 0.35);
  put('person', layers.display, -right + 0.9, 0.65, 0.35);
  put('approve', layers.display, right - 1.2, -5.1, 0.35);
  put('glass', layers.glass, 1.6, head - 0.35, 0.4);
  put('display', layers.display, 1.6, head - 0.35, 0.34);
  put('tray', layers.tray, 2.4, 6.4, 0);
  put('frame', layers.frame, right, -1.4, 0);
  put('back', layers.back, right - 1.2, head - 0.5, -0.35);
  put('passkey', things.passkey, -0.62, 0.95, 0.1);
  put('ai', things.ai, 0.52, 0.2, 0.05);
  put('fee', layers.tray, FEE.x + 0.12, 3.55 + FEE.y, -0.2);
  return anchors;
}

/** The logo's dots, from the wave's first colour to its last. */
function paintMark(mark: InstancedMesh, colours: Trio): void {
  const [first, second, third] = colours.map((colour) => new Color(colour)) as [
    Color,
    Color,
    Color,
  ];
  for (let index = 0; index < mark.count; index += 1) {
    const along = (index / (mark.count - 1)) * 2;
    const colour =
      along < 1 ? first.clone().lerp(second, along) : second.clone().lerp(third, along - 1);
    mark.setColorAt(index, colour);
  }
  if (mark.instanceColor !== null) mark.instanceColor.needsUpdate = true;
}
