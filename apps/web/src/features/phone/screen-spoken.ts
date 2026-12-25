import { INK, PAPER, SCREEN, type Brush } from './screen-brush';
import type { ScreenView } from './screen-view';

/** The heights the voice's bars keep to, middle ones tallest. */
const BARS = [0.35, 0.6, 0.85, 0.7, 1, 0.75, 0.9, 0.55, 0.3] as const;

/**
 * The check as it is heard: only the amount, the person and the voice, as
 * large as the screen allows. The phone is in dots while this shows, and
 * the check's own small lines would be lost in them.
 */
export function drawSpoken(brush: Brush, view: ScreenView, seconds: number): void {
  const { pen } = brush;
  const middle = SCREEN.width / 2;
  pen.save();
  pen.globalAlpha = view.spoken;
  pen.fillStyle = PAPER;
  brush.box(0, 86, SCREEN.width, SCREEN.height - 46, [34, 34, 0, 0]);
  pen.fill();
  pen.fillStyle = INK;
  brush.write('1.5', middle, 270, { size: 170, weight: 600, align: 'center' });
  brush.write('USDC', middle, 382, { size: 112, weight: 600, align: 'center' });
  brush.write('Mummy', middle, 506, { size: 92, weight: 600, align: 'center' });
  BARS.forEach((height, index) => {
    const beat = 0.5 + 0.5 * Math.sin(seconds * 7 + index * 1.7);
    const tall = 150 * height * (0.35 + 0.65 * beat * view.reading);
    brush.box(middle - 158 + index * 36, 668 - tall / 2, 22, tall, 11);
    pen.fill();
  });
  pen.restore();
}
