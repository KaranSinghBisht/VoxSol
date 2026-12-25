import { drawCheck } from './screen-check';
import { drawListening } from './screen-listen';
import { drawSent } from './screen-sent';
import { drawSpoken } from './screen-spoken';
import { SCREEN, type Brush } from './screen-brush';
import type { ScreenView } from './screen-view';

/**
 * Draws the phone's screen: the wallet listening, the check, sent, and
 * the check as it is spoken. It
 * is a drawing for the landing page's 3D phone, in the page's language and
 * fonts, with the same figures as the page's own example.
 */
export function drawScreen(brush: Brush, view: ScreenView, seconds: number): void {
  const { pen } = brush;
  pen.save();
  pen.fillStyle = '#060707';
  pen.fillRect(0, 0, SCREEN.width, SCREEN.height);
  if (view.check < 1) drawListening(brush, view, seconds);
  if (view.check > 0 && view.sent < 1) drawCheck(brush, view, seconds);
  if (view.sent > 0) drawSent(brush, view);
  if (view.spoken > 0) drawSpoken(brush, view, seconds);
  drawStatusBar(brush, view);
  pen.restore();
}

/** The hour and the battery, dark or light with what is under them. */
function drawStatusBar(brush: Brush, view: ScreenView): void {
  const { pen } = brush;
  const dark = view.sent > 0.75;
  pen.fillStyle = dark ? '#02180e' : '#f1f2f1';
  brush.write('9:41', 54, 40, { size: 17, weight: 600, align: 'center' });
  pen.globalAlpha = 0.4;
  pen.strokeStyle = pen.fillStyle;
  pen.lineWidth = 1.2;
  brush.box(316, 27, 26, 13, 4);
  pen.stroke();
  pen.globalAlpha = 1;
  brush.box(318, 29, 19, 9, 2.4);
  pen.fill();
  brush.box(343.5, 31, 2, 5, 1);
  pen.fill();
  for (let bar = 0; bar < 4; bar += 1) {
    brush.box(290 + bar * 5, 36 - bar * 2.6, 3.4, 4 + bar * 2.6, 1);
    pen.fill();
  }
}
