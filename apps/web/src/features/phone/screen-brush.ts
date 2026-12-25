import type { ScreenWords } from './screen-words';

/** The screen's own size, in points. It is drawn larger, by the brush's scale. */
export const SCREEN = { width: 390, height: 838 } as const;

export const INK = '#0d0e0e';
export const PAPER = '#f8f8f6';
export const GREY = '#596260';
export const LINE = '#c4cbc8';
export const ORANGE = '#ff7a1a';
export const GREEN = '#14f195';

export interface Lettering {
  readonly size: number;
  readonly weight?: number;
  readonly align?: CanvasTextAlign;
  /** The wide face, for headings and amounts. Hindi has its own. */
  readonly wide?: boolean;
}

/** The page's two font stacks, as the browser has named them. */
export interface Typefaces {
  readonly plain: string;
  readonly wide: string;
}

export interface Brush {
  readonly pen: CanvasRenderingContext2D;
  readonly words: ScreenWords;
  /** Traces a box with round corners, to be filled or stroked. */
  readonly box: (
    x: number,
    y: number,
    width: number,
    height: number,
    radius: number | number[],
  ) => void;
  /** Writes one line in the current colour. */
  readonly write: (text: string, x: number, y: number, lettering: Lettering) => void;
  /** Breaks `text` into lines no wider than `width`, for the same lettering. */
  readonly wrap: (text: string, width: number, lettering: Lettering) => readonly string[];
}

/** The page's fonts by the names the browser knows them by. */
export function typefacesOf(page: HTMLElement): Typefaces {
  const style = getComputedStyle(page);
  const [rupee, latin, wide, devanagari] = [
    '--font-rupee',
    '--font-latin',
    '--font-wide',
    '--font-devanagari',
  ].map((name) => style.getPropertyValue(name).trim());
  const plain = [rupee, latin, devanagari].filter(Boolean);
  const stack = (families: readonly (string | undefined)[]) =>
    [...families, 'system-ui', 'sans-serif'].filter(Boolean).join(', ');
  return { plain: stack(plain), wide: stack([rupee, wide, latin, devanagari]) };
}

/** A brush for the screen's picture. Everything after it is in points. */
export function screenBrush(
  pen: CanvasRenderingContext2D,
  words: ScreenWords,
  faces: Typefaces,
): Brush {
  const choose = ({ size, weight = 400, align = 'start', wide = false }: Lettering) => {
    pen.font = `${String(wide ? 400 : weight)} ${String(size)}px ${wide ? faces.wide : faces.plain}`;
    pen.textAlign = align;
  };
  return {
    pen,
    words,
    box: (x, y, width, height, radius) => {
      pen.beginPath();
      pen.roundRect(x, y, width, height, radius);
    },
    write: (text, x, y, lettering) => {
      choose(lettering);
      pen.fillText(text, x, y);
    },
    wrap: (text, width, lettering) => {
      choose(lettering);
      const lines: string[] = [];
      for (const word of text.split(' ')) {
        const last = lines.at(-1);
        const longer = last === undefined ? word : `${last} ${word}`;
        if (last !== undefined && pen.measureText(longer).width <= width) lines.pop();
        lines.push(pen.measureText(longer).width <= width ? longer : word);
      }
      return lines;
    },
  };
}
