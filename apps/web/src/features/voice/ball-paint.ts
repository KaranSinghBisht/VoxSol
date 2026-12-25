import { BAYER_8 } from '@/ui/dot-field-math';

/** The ball's drawing is this many pixels each way before the screen's own density. */
export const BALL_SIZE = 256;
const MIDDLE = BALL_SIZE / 2;
/** From one dot to the next, and how big a dot is. */
const PITCH = 5;
const DOT = 3.4;
/** The ball at rest, in dots from its middle to its edge. */
const RADIUS = 19;
/** Room for the swell past the resting edge. */
const REACH = 23;
/** The ring of ticks around it: how much of the longest recording is used. */
const TICKS = 60;
const RING = 121;

/** How the ball looks now. */
export interface BallView {
  /** How far it swells: 0 at rest, 1 while it listens. */
  readonly energy: number;
  /** How much of the longest recording is used, from 0 to 1. Null draws no ring. */
  readonly spent: number | null;
  readonly seconds: number;
  readonly colour: string;
  readonly quiet: string;
}

/** Whether the dot at this column and row is lit: a ball under a light from above. */
export function isLit(column: number, row: number, energy: number, seconds: number): boolean {
  const angle = Math.atan2(row, column);
  const swell =
    1 +
    0.02 * Math.sin(seconds * 1.6) +
    energy * 0.06 * Math.sin(angle * 5 + seconds * 5) +
    energy * 0.045 * Math.sin(angle * 9 - seconds * 7.5);
  const far = Math.hypot(row, column) / (RADIUS * swell);
  if (far > 1) return false;
  const height = Math.sqrt(1 - far * far);
  const light = (-row * 0.62 - column * 0.34) / RADIUS + height * 0.62;
  const wave = 0.18 * energy * Math.sin(far * 13 - seconds * 9);
  const cell = (((row % 8) + 8) % 8) * 8 + (((column % 8) + 8) % 8);
  return 0.2 + light * 0.88 + wave >= ((BAYER_8[cell] ?? 0) + 0.5) / 64;
}

function paintRing(pen: CanvasRenderingContext2D, view: BallView, spent: number): void {
  const used = Math.round(spent * TICKS);
  for (let tick = 0; tick < TICKS; tick += 1) {
    const angle = (tick / TICKS) * Math.PI * 2 - Math.PI / 2;
    pen.fillStyle = tick < used ? view.colour : view.quiet;
    pen.beginPath();
    pen.arc(
      MIDDLE + Math.cos(angle) * RING,
      MIDDLE + Math.sin(angle) * RING,
      tick < used ? 2.2 : 1.5,
      0,
      Math.PI * 2,
    );
    pen.fill();
  }
}

export function paintBall(pen: CanvasRenderingContext2D, view: BallView): void {
  pen.clearRect(0, 0, BALL_SIZE, BALL_SIZE);
  if (view.spent !== null) paintRing(pen, view, view.spent);
  pen.fillStyle = view.colour;
  for (let row = -REACH; row <= REACH; row += 1) {
    for (let column = -REACH; column <= REACH; column += 1) {
      if (!isLit(column, row, view.energy, view.seconds)) continue;
      pen.fillRect(MIDDLE + column * PITCH - DOT / 2, MIDDLE + row * PITCH - DOT / 2, DOT, DOT);
    }
  }
}
