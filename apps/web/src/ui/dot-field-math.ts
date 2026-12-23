/**
 * An 8 by 8 ordered-dither matrix: thresholds 0 to 63, spread evenly. A cell
 * is lit when the share of dots wanted there is above its threshold, which
 * turns a smooth fade into the pattern of dots.
 */
export const BAYER_8: readonly number[] = [
  0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28,
  52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7,
  39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21,
];

/** The threshold of one cell, from just above 0 to just under 1. */
function thresholdAt(column: number, row: number): number {
  return ((BAYER_8[(row % 8) * 8 + (column % 8)] ?? 0) + 0.5) / 64;
}

export type Rgb = readonly [number, number, number];

/** VoxSol's own colours, left to right: orange, blue, green (globals.css). */
export const HOUSE_STOPS: readonly Rgb[] = [
  [255, 122, 26],
  [46, 139, 255],
  [20, 241, 149],
];

/** "#rrggbb" as three numbers, or null for anything else. */
export function parseHex(colour: string): Rgb | null {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(colour.trim());
  if (match === null) return null;
  const channel = (at: 1 | 2 | 3) => Number.parseInt(match[at] ?? '0', 16);
  return [channel(1), channel(2), channel(3)];
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), high);
}

/** How far above the crest, as a share of its height, a few stray dots still show. */
const FRINGE = 0.3;
/** Above this height nothing is lit. */
export const FRINGE_TOP = 1 + FRINGE;

/** A number from 0 to 1 that is fixed for a cell and unlike its neighbours'. */
function scatterAt(column: number, row: number): number {
  const wave = Math.sin(column * 127.1 + row * 311.7) * 43758.5453;
  return wave - Math.floor(wave);
}

/**
 * Slow patches, from about 0.7 to 1.1, that thin the dots here and there
 * and drift with `seconds`, so the field is not the same all the way across.
 */
export function patchAt(column: number, row: number, seconds: number): number {
  const first = Math.sin(column * 0.085 + row * 0.11 + seconds * 0.25);
  const second = Math.sin(column * 0.031 - row * 0.17 + 1.7 - seconds * 0.18);
  const third = Math.sin(column * 0.19 + row * 0.045 + 4.1);
  return 0.9 + 0.14 * first * second + 0.05 * third;
}

/**
 * The share of cells lit around a cell: `up` is 0 at the foot of the wave
 * and 1 at its crest. Solid along the foot, thinning to almost nothing at
 * the crest, then a few stray dots above it, fewer the higher they are.
 */
export function densityAt(column: number, row: number, up: number, seconds: number): number {
  if (up >= FRINGE_TOP) return 0;
  if (up >= 1) return scatterAt(column, row) > (up - 1) / FRINGE ? 0.03 : 0;
  return Math.min(1.25, 0.04 + 1.45 * (1 - up) ** 1.1) * patchAt(column, row, seconds);
}

/** Whether the dot at a cell is lit, for the share of dots wanted there. */
export function isLit(column: number, row: number, density: number): boolean {
  return density > thresholdAt(column, row);
}

/**
 * Which of `count` colours the dot at a cell takes. The colours are never
 * blended: between two of them the dots alternate, more of the next colour
 * the further across, so orange meets blue without passing through grey.
 */
export function colourAt(across: number, column: number, row: number, count: number): number {
  if (count < 2) return 0;
  // The border between two colours leans a little, row by row.
  const lean = 0.03 * Math.sin(row * 0.09 + column * 0.013);
  const position = clamp(across + lean, 0, 1) * (count - 1);
  const index = Math.min(Math.floor(position), count - 2);
  // Each colour is pure for the first and last fifth of its stretch.
  const mix = clamp((position - index - 0.2) / 0.6, 0, 1);
  return mix > thresholdAt(column + 5, row + 3) ? index + 1 : index;
}

/** What stirs the wave besides time: a voice speaking, and a pointer near it. */
export interface Stir {
  /** 0 when the page is quiet, 1 while it speaks: taller, livelier swells. */
  readonly energy: number;
  /** Where the pointer is across the wave, 0 to 1. */
  readonly pointer: number;
  /** How much the pointer lifts the wave under it, 0 to 1. */
  readonly lift: number;
}

export const CALM: Stir = { energy: 0, pointer: 0.5, lift: 0 };

/**
 * The wave's height at `across`, from about half to a little over 1: a few
 * slow swells, like the outline of a voice, drifting with `seconds`. A voice
 * adds quick ripples; a pointer raises a soft hill under itself.
 */
export function waveHeight(across: number, seconds: number, stir: Stir = CALM): number {
  const x = across * Math.PI * 2;
  const swell =
    0.76 +
    0.13 * Math.sin(x * 1.3 + seconds * 0.35) +
    0.08 * Math.sin(x * 3.7 - seconds * 0.6 + 1.2) +
    0.04 * Math.sin(x * 9.1 + seconds * 1.1 + 0.4);
  // A ragged edge, a few dots wide, so the crest is not a smooth line.
  const rough = 0.025 * Math.sin(x * 31 - seconds * 0.9) * Math.sin(x * 13 + 2.2);
  const ripple = stir.energy * 0.22 * Math.sin(x * 14 - seconds * 7) * Math.sin(x * 2.3 + seconds);
  const distance = across - stir.pointer;
  const hill = stir.lift * 0.32 * Math.exp(-(distance * distance) / 0.012);
  return Math.min(Math.max(swell + rough + ripple + hill, 0.45), 1.15);
}
