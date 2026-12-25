import {
  BackSide,
  BoxGeometry,
  Color,
  DirectionalLight,
  Group,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';

/** The wave's three colours, as the page has them. */
export type Trio = readonly [string, string, string];

interface Lamp {
  /** Which way it is from the phone, its size, and how bright by day and by night. */
  readonly at: readonly [number, number, number];
  readonly size: readonly [number, number];
  readonly day: number;
  readonly night: number;
  /** Which of the wave's colours it takes at night. */
  readonly tint: 0 | 1 | 2 | null;
  /** How far it is turned on its own axis, in degrees. */
  readonly roll?: number;
}

/**
 * The studio: soft boxes around the phone. Metal shows nothing but what is
 * around it, so these are what it looks like: long lamps make the bright
 * bands along its sides, and the gaps between them make the dark ones.
 */
const LAMPS: readonly Lamp[] = [
  { at: [0, 9, 3], size: [10, 5], day: 2.6, night: 0.9, tint: null },
  { at: [-9, 1.5, 3], size: [2.4, 13], day: 5.2, night: 9, tint: 0 },
  { at: [9, 2.5, 1], size: [2, 12], day: 3.4, night: 8, tint: 1 },
  { at: [5.5, -8, 2.5], size: [7, 3], day: 0.5, night: 6, tint: 2 },
  { at: [4, 5, 9], size: [1.6, 7], day: 1.7, night: 1.1, tint: null },
  // The streak across the glass as the hero holds it.
  { at: [-8.5, 3.6, 6], size: [0.7, 9], day: 0, night: 1.8, tint: null, roll: 25 },
  { at: [-3, 1, -9], size: [9, 7], day: 1.1, night: 0.6, tint: 0 },
];

export interface Studio {
  readonly lights: Group;
  /** Sets how dark it is, 0 to 1, and the colours the lamps take when it is. */
  readonly set: (night: number, colours: Trio) => void;
  readonly dispose: () => void;
}

/** How many brightnesses lie between day and night: each has its reflections worked out once. */
const STEPS = 5;

/** What the metal reflects: dark walls, and the lamps. */
function buildRoom() {
  const room = new Scene();
  const walls = new MeshBasicMaterial({ side: BackSide });
  room.add(new Mesh(new BoxGeometry(24, 24, 24), walls));
  const lamps = LAMPS.map((lamp) => {
    const mesh = new Mesh(new PlaneGeometry(...lamp.size), new MeshBasicMaterial());
    mesh.position.set(...lamp.at);
    mesh.lookAt(0, 0, 0);
    mesh.rotateZ(((lamp.roll ?? 0) * Math.PI) / 180);
    room.add(mesh);
    return { lamp, material: mesh.material };
  });
  return { room, walls, lamps };
}

export function createStudio(renderer: WebGLRenderer, scene: Scene): Studio {
  const generator = new PMREMGenerator(renderer);
  const { room, walls, lamps } = buildRoom();
  const key = new DirectionalLight('#ffffff', 1);
  key.position.set(-9, 26, 22);
  castFrom(key);
  const lights = new Group();
  lights.add(key);
  let shown = '';
  let tinted = '';
  const kept = new Map<number, WebGLRenderTarget>();
  const forget = () => {
    for (const target of kept.values()) target.dispose();
    kept.clear();
  };
  return {
    lights,
    set: (night, colours) => {
      const step = Math.round(night * STEPS) / STEPS;
      const wanted = [step, ...colours].join();
      if (wanted === shown) return;
      shown = wanted;
      if (tinted !== colours.join()) forget();
      tinted = colours.join();
      key.intensity = 1.9 - 1.5 * step;
      const ready = kept.get(step);
      if (ready !== undefined) {
        scene.environment = ready.texture;
        return;
      }
      walls.color.setScalar(0.13 - 0.118 * step);
      for (const { lamp, material } of lamps) paintLamp(material.color, lamp, step, colours);
      const next = generator.fromScene(room, 0.025);
      kept.set(step, next);
      scene.environment = next.texture;
    },
    dispose: () => {
      forget();
      generator.dispose();
    },
  };
}

/** The one light that casts shadows, wide enough to hold the phone when it is apart. */
function castFrom(key: DirectionalLight): void {
  key.castShadow = true;
  key.shadow.mapSize.set(1536, 1536);
  key.shadow.radius = 5;
  key.shadow.bias = -0.0006;
  key.shadow.normalBias = 0.02;
  const view = key.shadow.camera;
  [view.left, view.right, view.bottom, view.top] = [-17, 17, -17, 17];
  [view.near, view.far] = [2, 90];
  view.updateProjectionMatrix();
}

function paintLamp(colour: Color, lamp: Lamp, night: number, colours: Trio): void {
  const tint = new Color(lamp.tint === null ? '#ffffff' : colours[lamp.tint]);
  colour.set('#ffffff').lerp(tint, lamp.tint === null ? 0 : night);
  colour.multiplyScalar(lamp.day + (lamp.night - lamp.day) * night);
}
