import { APPROVE, writeApprove } from './screen-check';
import { GREEN, SCREEN, type Brush } from './screen-brush';
import { ramp, type ScreenView } from './screen-view';

const DEEP = '#02180e';

/** Approved: green spreads from the button over the whole screen, and a tick is drawn. */
export function drawSent(brush: Brush, view: ScreenView): void {
  const { pen, words } = brush;
  const [x, y] = [SCREEN.width / 2, APPROVE.y + APPROVE.height / 2];
  pen.fillStyle = GREEN;
  pen.beginPath();
  pen.arc(x, y, view.sent * 760, 0, Math.PI * 2);
  pen.fill();
  // The button's words go as the green leaves the button, not under it.
  pen.save();
  pen.globalAlpha = 1 - ramp(view.sent, 0.05, 0.25);
  writeApprove(brush);
  pen.restore();
  const drawn = ramp(view.sent, 0.55, 0.95);
  if (drawn <= 0) return;
  pen.save();
  pen.globalAlpha = drawn;
  drawTick(pen, drawn);
  pen.fillStyle = DEEP;
  brush.write(words.sent, x, 520, { size: 38, wide: true, align: 'center' });
  brush.write('1.5 USDC · Mummy', x, 562, { size: 20, weight: 500, align: 'center' });
  pen.restore();
}

function drawTick(pen: CanvasRenderingContext2D, drawn: number): void {
  const x = SCREEN.width / 2;
  pen.strokeStyle = DEEP;
  pen.lineWidth = 19;
  pen.lineCap = 'round';
  pen.lineJoin = 'round';
  pen.setLineDash([230]);
  pen.lineDashOffset = 230 * (1 - drawn);
  pen.beginPath();
  pen.moveTo(x - 72, 372);
  pen.lineTo(x - 20, 424);
  pen.lineTo(x + 78, 312);
  pen.stroke();
  pen.setLineDash([]);
}
