import type { TokenSymbol } from '@voxsol/intents/tokens';
import { TOKEN_GROUND, TOKEN_PATHS } from '@/ui/token-paths';
import { GOLD } from './materials';
import { GREEN, GREY, INK, LINE, PAPER } from './screen-brush';

type Pen = CanvasRenderingContext2D;

/** A blank picture and its pen. The sizes are in the picture's own dots. */
function sheet(width: number, height: number): readonly [HTMLCanvasElement, Pen | null] {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width);
  canvas.height = Math.round(height);
  return [canvas, canvas.getContext('2d')];
}

/** Solana's three bars run from purple to green, as its own drawing has them. */
function solanaPaint(pen: Pen): CanvasGradient {
  const paint = pen.createLinearGradient(360.9, -37.5, 141.2, 383.3);
  paint.addColorStop(0, '#00ffa3');
  paint.addColorStop(1, '#dc1fff');
  return paint;
}

/** A token's own logo, filling a circle of `size` whose corner is at `x`, `y`. */
function drawLogo(pen: Pen, symbol: TokenSymbol, x: number, y: number, size: number): void {
  pen.save();
  pen.translate(x, y);
  pen.fillStyle = TOKEN_GROUND[symbol];
  pen.beginPath();
  pen.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2);
  pen.fill();
  if (symbol === 'SOL') {
    pen.scale(size / 40, size / 40);
    pen.translate(9.5, 11.8);
    pen.scale(0.0528, 0.0528);
    pen.fillStyle = solanaPaint(pen);
  } else {
    pen.scale(size / 2000, size / 2000);
    pen.fillStyle = '#fff';
  }
  for (const path of TOKEN_PATHS[symbol]) pen.fill(new Path2D(path));
  pen.restore();
}

/** The face of a coin: the token's logo to the edge. */
export function drawCoin(symbol: TokenSymbol): HTMLCanvasElement {
  const size = 512;
  const [canvas, pen] = sheet(size, size);
  if (pen === null) return canvas;
  pen.fillStyle = TOKEN_GROUND[symbol];
  pen.fillRect(0, 0, size, size);
  drawLogo(pen, symbol, 0, 0, size);
  return canvas;
}

/** A fingertip's ridges on gold: arches inside arches, their legs cut short here and there. */
export function drawFingerprint(): HTMLCanvasElement {
  const size = 512;
  const [canvas, pen] = sheet(size, size);
  if (pen === null) return canvas;
  pen.fillStyle = GOLD;
  pen.fillRect(0, 0, size, size);
  pen.strokeStyle = '#3a2408';
  pen.lineWidth = 17;
  pen.lineCap = 'round';
  // How wide each arch is, and how far down its left and right legs run.
  const arches = [
    [0, 300, 372],
    [38, 396, 330],
    [76, 356, 414],
    [114, 404, 352],
    [152, 330, 380],
    [190, 318, 300],
  ] as const;
  const [middle, top] = [size / 2, 236];
  for (const [half, left, right] of arches) {
    pen.beginPath();
    pen.moveTo(middle - half, left);
    pen.lineTo(middle - half, top);
    if (half > 0) pen.arc(middle, top, half, Math.PI, 0);
    pen.lineTo(middle + half, right);
    pen.stroke();
  }
  return canvas;
}

/** The check as a slip of paper: how much, to whom, and the bar that approves it. */
export function drawSlip(width: number, height: number, face: string): HTMLCanvasElement {
  const [canvas, pen] = sheet(width * 300, height * 300);
  if (pen === null) return canvas;
  pen.scale(300, 300);
  pen.fillStyle = PAPER;
  pen.fillRect(0, 0, width, height);
  drawLogo(pen, 'USDC', 0.17, 0.15, 0.36);
  pen.fillStyle = INK;
  write(pen, face, '1.5 USDC', 0.65, 0.415, 0.25);
  pen.fillStyle = GREY;
  write(pen, face, '≈ ₹135', width - 0.17, 0.4, 0.15, 'end');
  pen.strokeStyle = LINE;
  pen.lineWidth = 0.014;
  pen.setLineDash([0.05, 0.05]);
  pen.beginPath();
  pen.moveTo(0.17, 0.61);
  pen.lineTo(width - 0.17, 0.61);
  pen.stroke();
  pen.setLineDash([]);
  drawApproval(pen, width, height);
  return canvas;
}

/** The slip's foot: whom it is for, as a round mark and a line, and the green bar with its tick. */
function drawApproval(pen: Pen, width: number, height: number): void {
  const middle = (0.61 + height) / 2;
  pen.fillStyle = INK;
  pen.beginPath();
  pen.arc(0.31, middle, 0.1, 0, Math.PI * 2);
  pen.fill();
  pen.fillStyle = LINE;
  pen.beginPath();
  pen.roundRect(0.5, middle - 0.035, 0.72, 0.07, 0.035);
  pen.fill();
  const bar = { left: width - 1.72, wide: 1.55 };
  pen.fillStyle = GREEN;
  pen.beginPath();
  pen.roundRect(bar.left, middle - 0.115, bar.wide, 0.23, 0.05);
  pen.fill();
  pen.strokeStyle = INK;
  pen.lineWidth = 0.032;
  pen.lineCap = 'round';
  pen.lineJoin = 'round';
  const tick = bar.left + bar.wide / 2;
  pen.beginPath();
  pen.moveTo(tick - 0.07, middle + 0.005);
  pen.lineTo(tick - 0.015, middle + 0.055);
  pen.lineTo(tick + 0.08, middle - 0.055);
  pen.stroke();
}

/** Letters `size` high. The browser rounds very small ones, so they are written large and shrunk. */
function write(
  pen: Pen,
  face: string,
  text: string,
  x: number,
  y: number,
  size: number,
  align: CanvasTextAlign = 'start',
): void {
  pen.save();
  pen.translate(x, y);
  pen.scale(size / 40, size / 40);
  pen.font = `400 40px ${face}`;
  pen.textAlign = align;
  pen.fillText(text, 0, 0);
  pen.restore();
}

/** One word, pale on `ground`, in the middle of its picture. */
export function drawWord(
  text: string,
  size: { readonly width: number; readonly height: number },
  ground: string,
  face: string,
): HTMLCanvasElement {
  const [canvas, pen] = sheet(size.width * 260, size.height * 260);
  if (pen === null) return canvas;
  pen.fillStyle = ground;
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.fillStyle = '#c9cfcc';
  const letters = Math.min((canvas.width * 0.8) / (text.length * 0.9), canvas.height * 0.62);
  pen.font = `400 ${String(letters)}px ${face}`;
  pen.textAlign = 'center';
  pen.textBaseline = 'middle';
  pen.fillText(text, canvas.width / 2, canvas.height * 0.52);
  return canvas;
}
