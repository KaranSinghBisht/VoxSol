import {
  colourAt,
  densityAt,
  FRINGE_TOP,
  HOUSE_STOPS,
  isLit,
  parseHex,
  waveHeight,
  type Rgb,
  type Stir,
} from './dot-field-math';

/**
 * The grid's pitch and each dot's size, in CSS pixels. On a sharp screen
 * that is a dot of three pixels and a gap of two; on a plain one, two and one.
 */
const PITCH = 2.5;
const DOT = 1.5;
const VARIABLES = ['--wave-1', '--wave-2', '--wave-3'] as const;

/** The grid in the screen's own pixels, so every dot has sharp edges. */
interface Grid {
  readonly pitch: number;
  readonly dot: number;
  readonly columns: number;
  readonly rows: number;
}

function gridOf(width: number, height: number, ratio: number): Grid {
  const pitch = Math.max(2, Math.round(PITCH * ratio));
  const dot = Math.min(pitch - 1, Math.max(1, Math.round(DOT * ratio)));
  return { pitch, dot, columns: Math.ceil(width / pitch), rows: Math.ceil(height / pitch) };
}

/** The wave's colours as the page has them now, so a change shows on the next frame. */
function stopsOf(element: HTMLCanvasElement): readonly Rgb[] {
  const style = getComputedStyle(element);
  const stops = VARIABLES.map((name) => parseHex(style.getPropertyValue(name)));
  return stops.every((stop) => stop !== null) ? stops : HOUSE_STOPS;
}

/** A tile with one dot in its corner: stamped over the cells, it cuts the gaps between dots. */
function dotTile(grid: Grid): HTMLCanvasElement {
  const tile = document.createElement('canvas');
  tile.width = grid.pitch;
  tile.height = grid.pitch;
  tile.getContext('2d')?.fillRect(0, 0, grid.dot, grid.dot);
  return tile;
}

interface Frame {
  readonly reach: number;
  readonly seconds: number;
  readonly stir: Stir;
  readonly stops: readonly Rgb[];
}

/** Writes one pixel per cell: its colour where a dot is lit, nothing elsewhere. */
function fillCells(pixels: Uint8ClampedArray, grid: Grid, frame: Frame): void {
  const { columns, rows } = grid;
  pixels.fill(0);
  for (let column = 0; column < columns; column += 1) {
    const across = column / Math.max(columns - 1, 1);
    const crest = Math.max(waveHeight(across, frame.seconds, frame.stir) * frame.reach * rows, 1);
    for (let row = 0; row < rows; row += 1) {
      const up = row / crest;
      if (up >= FRINGE_TOP) break;
      if (!isLit(column, row, densityAt(column, row, up, frame.seconds))) continue;
      const colour = frame.stops[colourAt(across, column, row, frame.stops.length)];
      if (colour === undefined) continue;
      // Row 0 is the foot of the wave, the last line of the picture.
      const at = ((rows - 1 - row) * columns + column) * 4;
      pixels[at] = colour[0];
      pixels[at + 1] = colour[1];
      pixels[at + 2] = colour[2];
      pixels[at + 3] = 255;
    }
  }
}

/**
 * Draws the dot wave on `element`. Each frame it works out one small
 * picture with a pixel per dot, enlarges it without smoothing, and cuts
 * the gaps with a stamp: three drawing steps however many dots there are.
 */
export function createPainter(element: HTMLCanvasElement) {
  const cells = document.createElement('canvas');
  let image: ImageData | null = null;
  let stamp: CanvasPattern | null = null;
  let grid: Grid | null = null;
  const fit = (): Grid | null => {
    const ratio = Math.min(window.devicePixelRatio || 1, 3);
    const width = Math.round(element.clientWidth * ratio);
    const height = Math.round(element.clientHeight * ratio);
    if (width === 0 || height === 0) return null;
    if (grid !== null && element.width === width && element.height === height) return grid;
    element.width = width;
    element.height = height;
    grid = gridOf(width, height, ratio);
    cells.width = grid.columns;
    cells.height = grid.rows;
    image = null;
    stamp = null;
    return grid;
  };
  return (reach: number, seconds: number, stir: Stir): void => {
    const now = fit();
    const context = element.getContext('2d');
    const small = cells.getContext('2d');
    if (now === null || context === null || small === null) return;
    image ??= small.createImageData(now.columns, now.rows);
    stamp ??= context.createPattern(dotTile(now), 'repeat');
    fillCells(image.data, now, { reach, seconds, stir, stops: stopsOf(element) });
    small.putImageData(image, 0, 0);
    drawCells(context, cells, now, stamp);
  };
}

function drawCells(
  context: CanvasRenderingContext2D,
  cells: HTMLCanvasElement,
  grid: Grid,
  stamp: CanvasPattern | null,
): void {
  const width = grid.columns * grid.pitch;
  const height = grid.rows * grid.pitch;
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.globalCompositeOperation = 'source-over';
  context.clearRect(0, 0, context.canvas.width, context.canvas.height);
  // The foot of the wave sits on the canvas's bottom edge, less the last gap.
  context.translate(0, context.canvas.height - height + (grid.pitch - grid.dot));
  context.imageSmoothingEnabled = false;
  context.drawImage(cells, 0, 0, width, height);
  if (stamp === null) return;
  context.globalCompositeOperation = 'destination-in';
  context.fillStyle = stamp;
  context.fillRect(0, 0, width, height);
}
