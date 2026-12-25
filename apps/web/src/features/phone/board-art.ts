import { BOARD, CHIPS, CORNERS, FEE } from './board-plan';

const DOTS_PER_CM = 200;
/** A chip's black, the same on its sides (layers.ts). */
export const CHIP = '#0c0d0d';
const MASK = '#0b271e';
const TRACE = '#1c5443';
const GOLD = '#c08a35';
const PRINT = '#dfe5e2';

/** The board's picture, and which of it is bare metal: white where it is. */
export interface BoardArt {
  readonly colour: HTMLCanvasElement;
  readonly metal: HTMLCanvasElement;
}

function sheet(ground: string): readonly [HTMLCanvasElement, CanvasRenderingContext2D | null] {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(BOARD.width * DOTS_PER_CM);
  canvas.height = Math.round(BOARD.height * DOTS_PER_CM);
  const pen = canvas.getContext('2d');
  if (pen !== null) {
    pen.fillStyle = ground;
    pen.fillRect(0, 0, canvas.width, canvas.height);
    // From here on: centimetres from the board's middle, up the page.
    pen.translate(canvas.width / 2, canvas.height / 2);
    pen.scale(DOTS_PER_CM, -DOTS_PER_CM);
  }
  return [canvas, pen];
}

/** Draws the bare board: its traces under the black mask, its gold pads and its print. */
export function drawBoard(face: string): BoardArt {
  const [colour, pen] = sheet(MASK);
  // In three.js green is how rough a surface is and blue how metallic.
  const [metal, metalPen] = sheet('rgb(0, 150, 0)');
  if (pen !== null && metalPen !== null) {
    drawTraces(pen);
    for (const each of [pen, metalPen]) {
      each.fillStyle = each === pen ? GOLD : 'rgb(0, 70, 255)';
      each.strokeStyle = each.fillStyle;
      drawPads(each);
      drawFeePads(each);
    }
    drawPrint(pen, face);
  }
  return { colour, metal };
}

/** A bundle of traces that turns at 45 degrees on its way, as routed copper does. */
function bundle(
  pen: CanvasRenderingContext2D,
  from: readonly [number, number],
  to: readonly [number, number],
  count: number,
): void {
  const pitch = 0.075;
  for (let wire = 0; wire < count; wire += 1) {
    const shift = (wire - (count - 1) / 2) * pitch;
    const [x1, y1, x2, y2] = [from[0] + shift, from[1], to[0], to[1] + shift];
    const turn = Math.min(Math.abs(x2 - x1), Math.abs(y2 - y1)) * 0.5;
    const [sx, sy] = [Math.sign(x2 - x1), Math.sign(y2 - y1)];
    pen.beginPath();
    pen.moveTo(x1, y1);
    pen.lineTo(x1, y2 - sy * turn);
    pen.lineTo(x1 + sx * turn, y2);
    pen.lineTo(x2, y2);
    pen.stroke();
    pen.beginPath();
    pen.arc(x2, y2, 0.026, 0, Math.PI * 2);
    pen.fill();
  }
}

function drawTraces(pen: CanvasRenderingContext2D): void {
  pen.strokeStyle = TRACE;
  pen.fillStyle = '#3d5147';
  pen.lineWidth = 0.028;
  const runs: readonly (readonly [readonly [number, number], readonly [number, number], number])[] =
    [
      [[-1.9, 0.6], [-0.2, -0.2], 9],
      [[-0.9, 2.7], [1.0, 3.0], 7],
      [[1.5, 1.1], [0.2, 0.35], 8],
      [[2.2, 1.1], [2.95, 0.4], 6],
      [[-2.3, -0.6], [-2.95, 0.2], 6],
      [[-0.3, -0.5], [0.75, 0.1], 7],
      [[0.2, -2.2], [0.8, -2.0], 6],
      [[-2.2, -1.9], [-2.95, -3.0], 5],
      [[-0.9, -2.2], [0.1, -2.95], 7],
      [[2.6, -1.8], [1.0, -2.15], 7],
      [[-2.75, 2.5], [-2.95, 1.0], 4],
      [[0.55, 2.6], [0.1, 1.3], 6],
    ];
  for (const [from, to, count] of runs) bundle(pen, from, to, count);
}

/** Rows of gold along each chip's sides, and the board's screw holes. */
function drawPads(pen: CanvasRenderingContext2D): void {
  for (const chip of CHIPS) {
    const across = Math.floor(chip.width / 0.12);
    for (let pad = 0; pad < across; pad += 1) {
      const x = chip.x + (pad - (across - 1) / 2) * 0.12;
      for (const side of [1, -1]) {
        pen.fillRect(x - 0.03, chip.y + side * (chip.height / 2 + 0.03) - 0.05, 0.06, 0.1);
      }
    }
  }
  for (const [x, y] of CORNERS) {
    pen.beginPath();
    pen.arc(x, y, 0.17, 0, Math.PI * 2);
    pen.fill();
  }
}

/** The fee's place: a square of pads with nothing on them. */
function drawFeePads(pen: CanvasRenderingContext2D): void {
  const count = 9;
  const pitch = 0.155;
  for (let pad = 0; pad < count; pad += 1) {
    const along = (pad - (count - 1) / 2) * pitch;
    for (const side of [1, -1]) {
      const far = side * (FEE.size / 2);
      pen.fillRect(FEE.x + along - 0.045, FEE.y + far - 0.1, 0.09, 0.2);
      pen.fillRect(FEE.x + far - 0.1, FEE.y + along - 0.045, 0.2, 0.09);
    }
  }
  const ground = FEE.size * 0.27;
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      pen.fillRect(
        FEE.x + (sx * ground) / 1.6 - 0.19,
        FEE.y + (sy * ground) / 1.6 - 0.19,
        0.38,
        0.38,
      );
    }
  }
}

/** White print: part outlines, and a name beside the empty place. */
function drawPrint(pen: CanvasRenderingContext2D, face: string): void {
  pen.strokeStyle = PRINT;
  pen.lineWidth = 0.022;
  const edge = FEE.size / 2 + 0.17;
  pen.strokeRect(FEE.x - edge, FEE.y - edge, edge * 2, edge * 2);
  for (const chip of CHIPS) {
    const [w, h] = [chip.width / 2 + 0.1, chip.height / 2 + 0.1];
    pen.beginPath();
    pen.moveTo(chip.x - w, chip.y + h - 0.2);
    pen.lineTo(chip.x - w, chip.y + h);
    pen.lineTo(chip.x - w + 0.2, chip.y + h);
    pen.stroke();
  }
  pen.fillStyle = PRINT;
  print(pen, face, 'FEE', FEE.x - edge, FEE.y + edge + 0.09, 0.24);
  print(pen, face, 'VOXSOL', 0.45, -2.62, 0.4);
  print(pen, face, '3 1  1 2  2 6', 0.47, -2.9, 0.14);
}

/** The board is drawn with up being up; letters have to be turned over to match. */
function print(
  pen: CanvasRenderingContext2D,
  face: string,
  text: string,
  x: number,
  y: number,
  size: number,
): void {
  pen.save();
  pen.translate(x, y);
  pen.scale(size / 40, -size / 40);
  pen.font = `400 40px ${face}`;
  pen.fillText(text, 0, 0);
  pen.restore();
}

/** What is burnt into the top of a chip: its name, a dot for its first pin, and a line under it. */
export function drawChip(label: string, width: number, height: number, face: string) {
  const canvas = document.createElement('canvas');
  const scale = 260;
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const pen = canvas.getContext('2d');
  if (pen === null) return canvas;
  pen.fillStyle = CHIP;
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.fillStyle = '#c9cfcc';
  const size = Math.min((canvas.width * 0.8) / (label.length * 0.9), canvas.height * 0.26);
  pen.font = `400 ${String(size)}px ${face}`;
  pen.textAlign = 'center';
  pen.textBaseline = 'middle';
  pen.fillText(label, canvas.width / 2, canvas.height * 0.52);
  pen.globalAlpha = 0.55;
  pen.beginPath();
  pen.arc(canvas.width * 0.1, canvas.height * 0.14, canvas.height * 0.035, 0, Math.PI * 2);
  pen.fill();
  return canvas;
}
