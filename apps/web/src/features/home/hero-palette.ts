import type { Scene } from './iso';

/** Where the hero's origin sits in its 430 by 570 drawing. */
export const SCENE: Scene = { ox: 180, oy: 385 };
/** Paper, its shadow side, ink, grey words, and the lines that show how it was built. */
export const PAPER = '#f4f5f4';
export const SHADE = '#c9cfcc';
export const INK = '#0d0e0e';
export const GREY = '#596260';
export const GUIDE = 'rgb(241 242 241 / 0.4)';

/** The page's two font stacks (globals.css), for words inside a drawing. */
export const TEXT = {
  fontFamily: 'var(--font-rupee), var(--font-latin), var(--font-devanagari), sans-serif',
};
export const WIDE = {
  fontFamily:
    'var(--font-rupee), var(--font-wide), var(--font-latin), var(--font-devanagari), sans-serif',
};

/** The phone: 170 wide, 280 tall, 14 deep, its screen facing left. */
export const PHONE = { w: 170, h: 280, t: 14 } as const;

/** The hero's words, in the page's language. */
export interface HeroWords {
  /** "Check before you approve". */
  readonly title: string;
  readonly approve: string;
  /** "You say", then what is said. */
  readonly youSay: string;
  readonly command: string;
  /** "You send exactly". */
  readonly sends: string;
  readonly fee: string;
  readonly sent: string;
}

/** A step of the hero's loop, for lines that arrive one after another. */
export function nth(index: number): React.CSSProperties {
  return { '--i': index } as React.CSSProperties;
}

/** Class names joined, leaving out any that are missing. */
export function classes(...names: readonly (string | undefined)[]): string {
  return names.filter((name) => name !== undefined).join(' ');
}
