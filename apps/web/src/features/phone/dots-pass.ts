import {
  Color,
  HalfFloatType,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector4,
  WebGLRenderTarget,
  type Camera,
  type WebGLRenderer,
} from 'three';
import { BAYER_8 } from '@/ui/dot-field-math';
import type { Trio } from './studio';
import type { Place } from './track';

/** The grid the phone breaks into, in the page's pixels: the dot wave's, a little larger. */
const PITCH = 3;
const DOT = 2;

const VERTEX = `
void main() {
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/**
 * Turns the picture into the page's dots. Each cell of the grid takes the
 * brightness at its middle and is lit or not by the same 8 by 8 pattern as
 * the dot wave. `mixed` is how much of the phone has turned so far, from
 * its foot up. Around it, rings of dots go out while it speaks.
 */
const FRAGMENT = `
uniform sampler2D frame;
uniform vec2 size;
uniform vec2 grid;
uniform vec4 span;
uniform float mixed;
uniform float seconds;
uniform float voice;
uniform vec4 room;
uniform float bayer[64];
uniform vec3 waves[3];

float thresholdAt(vec2 cell) {
  vec2 at = mod(cell, 8.0);
  return (bayer[int(at.y) * 8 + int(at.x)] + 0.5) / 64.0;
}

vec3 colourAt(float across, vec2 cell) {
  float place = clamp(across, 0.0, 1.0) * 2.0;
  float nearer = clamp((fract(min(place, 1.999)) - 0.2) / 0.6, 0.0, 1.0);
  int first = place < 1.0 ? 0 : 1;
  return nearer > thresholdAt(cell + vec2(5.0, 3.0)) ? waves[first + 1] : waves[first];
}

void main() {
  vec4 plain = texture2D(frame, gl_FragCoord.xy / size);
  vec2 cell = floor(gl_FragCoord.xy / grid.x);
  vec2 middle = (cell + 0.5) * grid.x;
  vec2 out_ = (middle - span.xy) / span.w;
  float far = length(out_ * vec2(1.5, 1.0));
  float ripple = sin(far * 22.0 - seconds * 6.5);
  vec2 bend = normalize(out_ + 1e-4) * ripple * voice * 0.008 * span.w;
  vec4 seen = texture2D(frame, (middle + bend) / size);
  float light = sqrt(max(dot(seen.rgb, vec3(0.3, 0.55, 0.15)), 0.0));
  // The rings go through the phone as bands of light, so it seems to ring itself.
  light = light * (0.78 + (0.1 + 0.16 * voice) * ripple) * mix(1.12, 0.84, out_.y + 0.5);
  light = smoothstep(0.1, 0.92, light);
  float inside = smoothstep(1.0, 0.72, length((middle - room.xy) / room.zw));
  float ring = smoothstep(0.35, 1.0, ripple) * (0.09 + 0.55 * voice) * inside;
  float wanted = mix(ring, light, step(0.5, seen.a));
  vec2 within = mod(gl_FragCoord.xy, grid.x);
  float dot_ = step(max(within.x, within.y), grid.y);
  float lit = step(thresholdAt(cell), wanted) * dot_;
  float across = (middle.x - span.x) / (span.z * 1.15) + 0.5;
  vec4 dotted = vec4(colourAt(across, cell), 1.0) * lit;
  // The change sweeps up the phone from its foot, with a ragged edge of dots.
  float swept = (mixed * 1.4 - clamp(out_.y + 0.5, 0.0, 1.0)) / 0.4;
  float turned = step(thresholdAt(cell + vec2(2.0, 6.0)), swept);
  vec4 shown = mix(plain, dotted, turned);
  gl_FragColor = shown;
  #include <colorspace_fragment>
}`;

export interface DotsFrame {
  /** How much of the phone has turned into dots, and how loud it is, both 0 to 1. */
  readonly mixed: number;
  readonly voice: number;
  readonly seconds: number;
  readonly colours: Trio;
  /** The phone on the canvas: its middle, its width and its height, in the page's pixels. */
  readonly middle: readonly [number, number];
  readonly extent: readonly [number, number];
  /** The box the rings may fill, so they never run over the page's words. */
  readonly room: Place;
}

export interface DotsPass {
  readonly render: (scene: Scene, camera: Camera, frame: DotsFrame) => void;
  /** Builds what the first picture in dots needs, and shows nothing. */
  readonly warm: (scene: Scene, camera: Camera) => void;
  readonly dispose: () => void;
}

function dotsMaterial(target: WebGLRenderTarget): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    premultipliedAlpha: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    uniforms: {
      frame: { value: target.texture },
      size: { value: new Vector2() },
      grid: { value: new Vector2() },
      span: { value: new Vector4() },
      room: { value: new Vector4() },
      mixed: { value: 0 },
      seconds: { value: 0 },
      voice: { value: 0 },
      bayer: { value: [...BAYER_8] },
      waves: { value: [new Color(), new Color(), new Color()] },
    },
  });
}

/** Draws a scene in dots. */
export function createDotsPass(renderer: WebGLRenderer): DotsPass {
  const target = new WebGLRenderTarget(1, 1, { samples: 4, type: HalfFloatType });
  const material = dotsMaterial(target);
  const screen = new Scene();
  const quad = new Mesh(new PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  screen.add(quad);
  const flat = new OrthographicCamera();
  const size = new Vector2();
  /** Draws the scene where it is not seen, for the dots to be made from. */
  const drawAside = (scene: Scene, camera: Camera) => {
    renderer.getDrawingBufferSize(size);
    if (target.width !== size.x || target.height !== size.y) target.setSize(size.x, size.y);
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
  };
  return {
    render: (scene, camera, frame) => {
      drawAside(scene, camera);
      describe(material, frame, size, renderer.getPixelRatio());
      renderer.render(screen, flat);
    },
    warm: (scene, camera) => {
      drawAside(scene, camera);
      renderer.compile(screen, flat);
    },
    dispose: () => {
      target.dispose();
      material.dispose();
      quad.geometry.dispose();
    },
  };
}

function describe(material: ShaderMaterial, frame: DotsFrame, size: Vector2, ratio: number): void {
  const set = (name: string, value: unknown) => {
    const uniform = material.uniforms[name];
    if (uniform !== undefined) uniform.value = value;
  };
  const pitch = Math.max(2, Math.round(PITCH * ratio));
  set('size', size);
  set('grid', new Vector2(pitch, Math.max(1, Math.round((DOT / PITCH) * pitch))));
  const [x, y] = frame.middle;
  const [width, height] = frame.extent;
  set('span', new Vector4(x * ratio, size.y - y * ratio, width * ratio, height * ratio));
  const { room } = frame;
  set(
    'room',
    new Vector4(
      room.x * ratio,
      size.y - room.y * ratio,
      (room.width * ratio) / 2,
      (room.height * ratio) / 2,
    ),
  );
  set('mixed', frame.mixed);
  set('voice', frame.voice);
  set('seconds', frame.seconds);
  set(
    'waves',
    frame.colours.map((colour) => new Color(colour)),
  );
}
