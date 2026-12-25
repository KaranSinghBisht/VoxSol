import type { CanvasTexture } from 'three';
import { picture } from './materials';
import { drawScreen } from './screen-art';
import { SCREEN, screenBrush, type Typefaces } from './screen-brush';
import type { ScreenView } from './screen-view';
import type { ScreenWords } from './screen-words';

/** The phone's screen, drawn on a canvas that the model wears. */
export interface LiveScreen {
  readonly texture: CanvasTexture;
  /** Draws it again, only when it would look different, and not more often than it needs. */
  readonly show: (view: ScreenView, seconds: number) => void;
}

/** Pictures a second: giving the graphics card a new screen is the dearest part of a frame. */
const RATE = 24;

/** Whether anything on the screen moves by itself: the voice's dots, or the check being read. */
function alive(view: ScreenView): boolean {
  return view.check < 1 || (view.reading > 0 && (view.sent < 1 || view.spoken > 0));
}

/** What the screen looks like, as text: the same text is the same picture. */
export function lookOf(view: ScreenView, seconds: number): string {
  const parts = Object.values(view).map((part: number) => part.toFixed(3));
  return [...parts, alive(view) ? Math.floor(seconds * RATE) : 0].join();
}

export function createLiveScreen(
  words: ScreenWords,
  faces: Typefaces,
  sharpness: number,
): LiveScreen {
  const canvas = document.createElement('canvas');
  // A phone's window holds a smaller phone, which needs fewer points.
  const scale = window.innerWidth < 640 ? 1.5 : 2;
  canvas.width = SCREEN.width * scale;
  canvas.height = SCREEN.height * scale;
  const pen = canvas.getContext('2d');
  pen?.scale(scale, scale);
  const brush = pen === null ? null : screenBrush(pen, words, faces);
  const texture = picture(canvas, sharpness);
  const drawn = { look: '', at: -1 };
  return {
    texture,
    show: (view, seconds) => {
      const look = lookOf(view, seconds);
      const since = seconds - drawn.at;
      if (brush === null || look === drawn.look || (since >= 0 && since < 0.9 / RATE)) return;
      drawn.look = look;
      drawn.at = seconds;
      drawScreen(brush, view, seconds);
      texture.needsUpdate = true;
    },
  };
}
