import { GREEN, GREY, INK, LINE, ORANGE, PAPER, SCREEN, type Brush } from './screen-brush';
import { clamp01, type ScreenView } from './screen-view';

const LEFT = 28;
const RIGHT = SCREEN.width - LEFT;
/** Where the sheet's top edge rests. */
const TOP = 86;

/** The check: a sheet that comes up over the wallet, its lines arriving one by one. */
export function drawCheck(brush: Brush, view: ScreenView, seconds: number): void {
  const { pen, words } = brush;
  const drop = (1 - view.check) * (SCREEN.height - TOP);
  pen.save();
  pen.translate(0, drop);
  pen.fillStyle = PAPER;
  brush.box(0, TOP, SCREEN.width, SCREEN.height - TOP + 40, [34, 34, 0, 0]);
  pen.fill();
  pen.fillStyle = LINE;
  brush.box(SCREEN.width / 2 - 20, TOP + 12, 40, 5, 2.5);
  pen.fill();
  const lines: readonly (() => void)[] = [
    () => {
      pen.fillStyle = GREY;
      brush.write(words.title, LEFT, TOP + 58, { size: 17, weight: 500 });
    },
    () => {
      drawAmount(brush);
    },
    () => {
      drawPerson(brush);
    },
    () => {
      drawFee(brush);
    },
    () => {
      drawReading(brush, view.reading, seconds);
      drawApprove(brush, view.pressed);
    },
  ];
  lines.forEach((draw, index) => {
    const shown = clamp01(view.lines * (lines.length + 1) - index);
    if (shown <= 0) return;
    pen.save();
    pen.globalAlpha = shown;
    pen.translate(0, (1 - shown) * 16);
    draw();
    pen.restore();
  });
  pen.restore();
}

function drawAmount(brush: Brush): void {
  const { pen, words } = brush;
  pen.fillStyle = GREY;
  brush.write(words.sends, LEFT, 196, { size: 15 });
  drawCoin(pen, LEFT + 21, 238);
  pen.fillStyle = INK;
  brush.write('1.5 USDC', LEFT + 56, 252, { size: 37, wide: true });
  pen.fillStyle = GREY;
  brush.write('≈ ₹135', LEFT, 296, { size: 19 });
}

/** USD Coin's own mark: a white dollar between two arcs, on its blue. */
function drawCoin(pen: CanvasRenderingContext2D, x: number, y: number): void {
  pen.fillStyle = '#2775ca';
  pen.beginPath();
  pen.arc(x, y, 21, 0, Math.PI * 2);
  pen.fill();
  pen.strokeStyle = '#ffffff';
  pen.lineWidth = 2.6;
  for (const [from, to] of [
    [-1.1, 1.1],
    [Math.PI - 1.1, Math.PI + 1.1],
  ] as const) {
    pen.beginPath();
    pen.arc(x, y, 14.5, from, to);
    pen.stroke();
  }
  pen.fillStyle = '#ffffff';
  pen.font = '600 21px system-ui, sans-serif';
  pen.textAlign = 'center';
  pen.fillText('$', x, y + 7.5);
}

function drawPerson(brush: Brush): void {
  const { pen, words } = brush;
  drawRule(pen, 326);
  pen.fillStyle = INK;
  pen.beginPath();
  pen.arc(LEFT + 24, 380, 24, 0, Math.PI * 2);
  pen.fill();
  pen.fillStyle = PAPER;
  brush.write('M', LEFT + 24, 387, { size: 19, weight: 600, align: 'center' });
  pen.fillStyle = GREY;
  brush.write(words.to, LEFT + 64, 364, { size: 14 });
  pen.fillStyle = INK;
  brush.write('Mummy', LEFT + 64, 388, { size: 21, weight: 600 });
  pen.fillStyle = GREY;
  brush.write('7xKX…gAsU', LEFT + 64, 409, { size: 14 });
}

function drawFee(brush: Brush): void {
  const { pen, words } = brush;
  drawRule(pen, 434);
  pen.fillStyle = GREY;
  brush.write(words.fee, LEFT, 468, { size: 16 });
  pen.fillStyle = INK;
  brush.write('0.000005 SOL', RIGHT, 468, { size: 16, weight: 500, align: 'end' });
  drawRule(pen, 492);
}

function drawRule(pen: CanvasRenderingContext2D, y: number): void {
  pen.strokeStyle = LINE;
  pen.lineWidth = 1.4;
  pen.setLineDash([4, 5]);
  pen.beginPath();
  pen.moveTo(LEFT, y);
  pen.lineTo(RIGHT, y);
  pen.stroke();
  pen.setLineDash([]);
}

/** The speaker and the voice's dotted line: straight when quiet, a wave while it reads. */
function drawReading(brush: Brush, reading: number, seconds: number): void {
  const { pen, words } = brush;
  pen.fillStyle = ORANGE;
  pen.beginPath();
  pen.arc(LEFT + 23, 562, 23, 0, Math.PI * 2);
  pen.fill();
  drawSpeaker(pen, LEFT + 23, 562);
  pen.fillStyle = GREY;
  brush.write(words.reading, LEFT + 62, 548, { size: 15 });
  const blend = pen.createLinearGradient(LEFT + 62, 0, RIGHT, 0);
  blend.addColorStop(0, ORANGE);
  blend.addColorStop(0.5, '#2e8bff');
  blend.addColorStop(1, GREEN);
  pen.fillStyle = blend;
  for (let x = LEFT + 62; x <= RIGHT; x += 6.4) {
    const swing =
      reading * Math.sin(x * 0.07 - seconds * 9) * (5 + 4 * Math.sin(seconds * 5 + x * 0.02));
    pen.beginPath();
    pen.arc(x, 574 + swing, 2.1, 0, Math.PI * 2);
    pen.fill();
  }
}

function drawSpeaker(pen: CanvasRenderingContext2D, x: number, y: number): void {
  pen.fillStyle = INK;
  pen.beginPath();
  pen.moveTo(x - 10, y - 4);
  pen.lineTo(x - 5, y - 4);
  pen.lineTo(x + 1.5, y - 9.5);
  pen.lineTo(x + 1.5, y + 9.5);
  pen.lineTo(x - 5, y + 4);
  pen.lineTo(x - 10, y + 4);
  pen.closePath();
  pen.fill();
  pen.strokeStyle = INK;
  pen.lineWidth = 2.2;
  pen.lineCap = 'round';
  for (const radius of [5, 9]) {
    pen.beginPath();
    pen.arc(x + 2, y, radius, -0.75, 0.75);
    pen.stroke();
  }
}

/** Where Approve is, which the green spreads from. */
export const APPROVE = { x: LEFT, y: 690, width: RIGHT - LEFT, height: 68 } as const;

function drawApprove(brush: Brush, pressed: number): void {
  const { pen, words } = brush;
  const inset = pressed * 5;
  pen.fillStyle = GREY;
  brush.write(words.from, SCREEN.width / 2, APPROVE.y - 22, { size: 15, align: 'center' });
  pen.fillStyle = GREEN;
  brush.box(
    APPROVE.x + inset,
    APPROVE.y + inset * 0.6,
    APPROVE.width - inset * 2,
    APPROVE.height - inset * 1.2,
    14,
  );
  pen.fill();
  writeApprove(brush);
}

export function writeApprove({ pen, words, write }: Brush): void {
  pen.fillStyle = '#02180e';
  write(words.approve, SCREEN.width / 2, APPROVE.y + 41, {
    size: 19,
    weight: 600,
    align: 'center',
  });
}
