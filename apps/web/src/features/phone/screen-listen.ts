import { BAYER_8 } from '@/ui/dot-field-math';
import { ORANGE, SCREEN, type Brush } from './screen-brush';
import type { ScreenView } from './screen-view';

const PITCH = 6.5;
const REACH = 21;
const MIDDLE = { x: SCREEN.width / 2, y: 330 };

/** The wallet listening: a ball of dots that swells with the voice, and the words as they are said. */
export function drawListening(brush: Brush, view: ScreenView, seconds: number): void {
  const { pen, words } = brush;
  const voice = view.said > 0 && view.said < 1 ? 1 : 0.35;
  drawBall(pen, seconds, voice);
  pen.fillStyle = ORANGE;
  for (let bar = 0; bar < 5; bar += 1) {
    const height = 5 + 11 * voice * Math.abs(Math.sin(seconds * 7 + bar * 1.3));
    brush.box(MIDDLE.x - 16 + bar * 7, 118 - height / 2, 3.4, height, 1.7);
    pen.fill();
  }
  pen.fillStyle = '#9ba39f';
  brush.write(words.listening, MIDDLE.x, 152, { size: 16, align: 'center' });
  drawSaid(brush, view.said, seconds);
}

/** The command, a word at a time, with a cursor while there is more to come. */
function drawSaid(brush: Brush, said: number, seconds: number): void {
  const { pen, words } = brush;
  const lettering = { size: 34, weight: 600 };
  pen.fillStyle = '#9ba39f';
  brush.write(words.youSay, 30, 600, { size: 16 });
  const lines = brush.wrap(words.command, SCREEN.width - 60, lettering);
  const total = words.command.split(' ').length;
  let left = Math.ceil(said * total);
  lines.forEach((line, row) => {
    const shown = line.split(' ').slice(0, Math.max(left, 0));
    left -= line.split(' ').length;
    pen.fillStyle = '#f1f2f1';
    const text = shown.join(' ');
    brush.write(text, 30, 646 + row * 44, lettering);
    if (said >= 1 || left > 0 || (shown.length === 0 && row > 0)) return;
    if (Math.sin(seconds * 8) < -0.2) return;
    pen.fillStyle = ORANGE;
    brush.box(34 + pen.measureText(text).width, 618 + row * 44, 3, 34, 1.5);
    pen.fill();
  });
}

/** A ball lit from above, drawn only in dots: closer together where it is lighter. */
function drawBall(pen: CanvasRenderingContext2D, seconds: number, voice: number): void {
  pen.fillStyle = ORANGE;
  for (let row = -REACH; row <= REACH; row += 1) {
    for (let column = -REACH; column <= REACH; column += 1) {
      const angle = Math.atan2(row, column);
      const swell =
        1 +
        voice * 0.07 * Math.sin(angle * 5 + seconds * 5) +
        voice * 0.05 * Math.sin(angle * 9 - seconds * 7.5);
      const far = Math.hypot(row, column) / (REACH * 0.8 * swell);
      if (far > 1) continue;
      const height = Math.sqrt(1 - far * far);
      const light = (-row * 0.62 - column * 0.34) / (REACH * 0.8) + height * 0.62;
      const wave = 0.16 * voice * Math.sin(far * 13 - seconds * 9);
      const threshold =
        ((BAYER_8[(((row % 8) + 8) % 8) * 8 + (((column % 8) + 8) % 8)] ?? 0) + 0.5) / 64;
      if (0.12 + light * 0.9 + wave < threshold) continue;
      pen.fillRect(MIDDLE.x + column * PITCH - 2, MIDDLE.y + row * PITCH - 2, 4.4, 4.4);
    }
  }
}
