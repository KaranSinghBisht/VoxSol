import { HOUSE_STOPS, parseHex, type Rgb } from '../dot-field-math';
import { LIGHT_FRAGMENT, LIGHT_VERTEX } from './light-shader';

/** What moves the light: time, a pointer, and a voice. */
export interface LightStir {
  readonly seconds: number;
  /** How far the light leans, -1 to 1 each way. */
  readonly lean: readonly [number, number];
  readonly voice: number;
}

export interface LightPainter {
  readonly paint: (stir: LightStir) => void;
  readonly dispose: () => void;
}

/** More of the screen's own pixels than this only cost time: the light has one sharp edge a rib. */
const MOST_PIXELS = 1.5;
/** From this width up the panel has its words on the left and room for the light on the right. */
const WIDE = 1024;

/** Where the light stands on its panel and how far it reaches, as shares of the panel's sides. */
interface Stand {
  readonly source: readonly [number, number];
  readonly spread: readonly [number, number];
  /** Where the last of it ends, however it drifts, in shares of its reach. */
  readonly edge: number;
}

/** What a panel asks of its light. */
export interface LightWish {
  /** On a narrow panel, how far down the light stands, as a share of the panel's height. */
  readonly low: number;
  /** Dimmer, and not so far: for a panel whose words or figures may run into the light. */
  readonly calm?: boolean;
}

/** How bright a calm light is. White words on it stay easy to read, wherever they fall. */
const CALM = 0.66;

/** In the top right corner of a wide panel; `low` down the right side of a narrow one. */
export function standOn(width: number, height: number, { low, calm = false }: LightWish): Stand {
  const far = calm ? 0.7 : 1;
  if (width >= WIDE)
    return { source: [1, 0], spread: [0.64 * far, 1.02 * (calm ? 0.9 : 1)], edge: 1.3 };
  return { source: [1.04, low], spread: [0.92 * far, (0.72 * far * width) / height], edge: 1.06 };
}

const HOUSE_GLOW: Rgb = [255, 122, 26];

/** The colours as the page has them now, so that a change shows on the next picture. */
function coloursOf(element: HTMLElement): readonly [Rgb, Rgb, Rgb] {
  const style = getComputedStyle(element);
  const read = (name: string, house: Rgb | undefined) =>
    parseHex(style.getPropertyValue(name)) ?? house ?? HOUSE_GLOW;
  return [
    read('--wave-glow', HOUSE_GLOW),
    read('--wave-2', HOUSE_STOPS[1]),
    read('--wave-3', HOUSE_STOPS[2]),
  ];
}

function program(gl: WebGL2RenderingContext): WebGLProgram | null {
  const built = gl.createProgram();
  const parts = [
    [gl.VERTEX_SHADER, LIGHT_VERTEX],
    [gl.FRAGMENT_SHADER, LIGHT_FRAGMENT],
  ] as const;
  for (const [kind, source] of parts) {
    const shader = gl.createShader(kind);
    if (shader === null) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(built, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(built);
  return gl.getProgramParameter(built, gl.LINK_STATUS) === true ? built : null;
}

/** Sets what the light reads for one picture: `places` finds each by its name in the shader. */
function setLight(
  gl: WebGL2RenderingContext,
  places: Readonly<Record<string, WebGLUniformLocation | null>>,
  element: HTMLCanvasElement,
  wish: LightWish,
  { seconds, lean, voice }: LightStir,
): void {
  const stand = standOn(element.clientWidth, element.clientHeight, wish);
  gl.uniform2f(places['room'] ?? null, element.width, element.height);
  gl.uniform1f(places['ratio'] ?? null, element.width / element.clientWidth);
  gl.uniform1f(places['seconds'] ?? null, seconds);
  gl.uniform2f(places['lean'] ?? null, ...lean);
  gl.uniform1f(places['voice'] ?? null, voice);
  gl.uniform2f(places['source'] ?? null, ...stand.source);
  gl.uniform2f(places['spread'] ?? null, ...stand.spread);
  gl.uniform1f(places['edge'] ?? null, stand.edge);
  gl.uniform1f(places['strength'] ?? null, wish.calm === true ? CALM : 1);
  coloursOf(element).forEach((colour, index) => {
    const [red, green, blue] = colour.map((part) => part / 255) as [number, number, number];
    gl.uniform3f(places[COLOURS[index] ?? ''] ?? null, red, green, blue);
  });
}

/** The shader's names for the three colours, in the order `coloursOf` gives them. */
const COLOURS = ['glow', 'second', 'third'] as const;
/** Everything the shader reads. */
const READ = [
  ...['room', 'ratio', 'seconds', 'lean', 'voice', 'source', 'spread', 'edge', 'strength'],
  ...COLOURS,
] as const;

/** Paints the light on `element`, or null where the browser cannot. */
export function createLightPainter(
  element: HTMLCanvasElement,
  wish: LightWish,
): LightPainter | null {
  const gl = element.getContext('webgl2', { antialias: false, powerPreference: 'low-power' });
  if (gl === null) return null;
  const light = program(gl);
  if (light === null) return null;
  const places = Object.fromEntries(
    READ.map((name) => [name, gl.getUniformLocation(light, name)] as const),
  );
  return {
    paint: (stir) => {
      const ratio = Math.min(window.devicePixelRatio || 1, MOST_PIXELS);
      const width = Math.round(element.clientWidth * ratio);
      const height = Math.round(element.clientHeight * ratio);
      if (width === 0 || height === 0) return;
      if (element.width !== width) element.width = width;
      if (element.height !== height) element.height = height;
      gl.viewport(0, 0, width, height);
      gl.useProgram(light);
      setLight(gl, places, element, wish, stir);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose: () => {
      gl.deleteProgram(light);
      // A browser holds only a few of these. A canvas still on the page may be drawn on again.
      if (!element.isConnected) gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
