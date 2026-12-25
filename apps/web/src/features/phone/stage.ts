import {
  CanvasTexture,
  type Mesh,
  PCFShadowMap,
  PerspectiveCamera,
  Scene,
  Vector3,
  WebGLRenderer,
} from 'three';
import { PHONE } from './body';
import { createDotsPass, type DotsPass } from './dots-pass';
import { createLiveScreen, type LiveScreen } from './live-screen';
import type { Pose } from './pose';
import { createRig, type AnchorName, type Rig } from './rig';
import type { Typefaces } from './screen-brush';
import { mixViews, ramp, viewAt } from './screen-view';
import type { ScreenWords } from './screen-words';
import { createShade, type Shade } from './shade';
import { createStudio, type Studio, type Trio } from './studio';
import type { Place } from './track';

const VIEW_ANGLE = 24;
const DISTANCE = 60;
/** How many centimetres of the scene the window's height shows. */
const TALL = 2 * DISTANCE * Math.tan((VIEW_ANGLE * Math.PI) / 360);
/** A place narrower than this share of its height holds a smaller phone. */
const NARROWEST = 0.74;

/** Everything one picture needs. */
export interface StageFrame {
  readonly pose: Pose;
  readonly place: Place;
  readonly seconds: number;
  /** Where the payment playing on the screen is. */
  readonly playhead: number;
  /** How much something on the page is speaking, 0 to 1. */
  readonly voice: number;
  /** How far a hand or a pointer has turned it, in degrees: aside, and up. */
  readonly nudge: readonly [number, number];
  readonly colours: Trio;
}

export interface Stage {
  readonly show: (frame: StageFrame) => void;
  /** Fits the picture to the window. A lower `sharpness` draws fewer pixels. */
  readonly fit: (width: number, height: number, sharpness: number) => void;
  /** Where an anchor is in the last picture, in the window's pixels. */
  readonly find: (name: AnchorName) => readonly [number, number];
  /** Makes the dots ready before they are first seen, so that the page does not stop for them. */
  readonly warm: () => void;
  readonly dispose: () => void;
}

interface Parts {
  readonly renderer: WebGLRenderer;
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  readonly studio: Studio;
  readonly rig: Rig;
  readonly dots: DotsPass;
  readonly shade: Shade;
  readonly screen: LiveScreen;
}

/** Sets up the phone, its lights and its screen on `canvas`. Throws where there is no WebGL. */
export function createStage(
  canvas: HTMLCanvasElement,
  words: ScreenWords,
  faces: Typefaces,
): Stage {
  const parts = assemble(canvas, words, faces);
  const { renderer, camera, rig } = parts;
  let window_ = { width: 1, height: 1 };
  const point = new Vector3();
  return {
    show: (frame) => {
      show(parts, frame, window_);
    },
    fit: (width, height, sharpness) => {
      window_ = { width, height };
      renderer.setPixelRatio(sharpness);
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    },
    find: (name) => {
      rig.find(name, point).project(camera);
      return [((point.x + 1) / 2) * window_.width, ((1 - point.y) / 2) * window_.height];
    },
    warm: () => {
      parts.dots.warm(parts.scene, camera);
    },
    dispose: () => {
      dispose(parts);
      // A browser holds only a few of these. A canvas still on the page may be drawn on again.
      if (!canvas.isConnected) renderer.forceContextLoss();
    },
  };
}

function assemble(canvas: HTMLCanvasElement, words: ScreenWords, faces: Typefaces): Parts {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  const sharpness = Math.min(renderer.capabilities.getMaxAnisotropy(), 12);
  const scene = new Scene();
  const studio = createStudio(renderer, scene);
  const screen = createLiveScreen(words, faces, sharpness);
  const rig = createRig(screen.texture, faces.wide, sharpness);
  const shade = createShade();
  scene.add(studio.lights, rig.root, shade.mesh);
  const camera = new PerspectiveCamera(VIEW_ANGLE, 1, 5, 160);
  camera.position.z = DISTANCE;
  return { renderer, scene, camera, studio, rig, dots: createDotsPass(renderer), shade, screen };
}

function show(
  parts: Parts,
  frame: StageFrame,
  window_: { readonly width: number; readonly height: number },
): void {
  const { renderer, scene, camera, studio, rig, screen } = parts;
  const { pose, place, seconds, colours } = frame;
  if (pose.bare < 0.98) {
    const view = mixViews(pose.screen, viewAt(frame.playhead), pose.playing);
    screen.show({ ...view, reading: Math.max(view.reading, frame.voice) }, seconds);
  }
  const tall = Math.min(place.height, place.width / NARROWEST) * pose.size;
  const perPixel = TALL / window_.height;
  rig.pose({ ...pose, turn: pose.turn + frame.nudge[0], tip: pose.tip + frame.nudge[1] });
  rig.colour(colours);
  rig.live(pose, seconds, frame.voice);
  rig.root.scale.setScalar((tall * perPixel) / PHONE.height);
  const [x, y] = [place.x + pose.right * place.height, place.y - pose.up * tall];
  rig.root.position.set((x - window_.width / 2) * perPixel, (window_.height / 2 - y) * perPixel, 0);
  parts.shade.follow(rig, pose);
  studio.set(pose.night, colours);
  // It is whole again before it comes apart, and still whole while it leaves the step before.
  const dotted = ramp(pose.dots, 0.45, 1);
  if (dotted <= 0) {
    renderer.render(scene, camera);
    return;
  }
  parts.dots.render(scene, camera, {
    mixed: dotted,
    voice: frame.voice,
    seconds,
    colours,
    middle: [x, y],
    extent: [tall * (PHONE.width / PHONE.height), tall],
    room: place,
  });
}

/** Gives back everything the graphics card holds. */
function dispose(parts: Parts): void {
  parts.scene.traverse((part) => {
    const mesh = part as Partial<Mesh>;
    mesh.geometry?.dispose();
    for (const material of [mesh.material ?? []].flat()) {
      for (const value of Object.values(material)) {
        if (value instanceof CanvasTexture) value.dispose();
      }
      material.dispose();
    }
  });
  parts.dots.dispose();
  parts.studio.dispose();
  parts.renderer.dispose();
}
