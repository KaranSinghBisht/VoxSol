/** The button's box in the window, as getBoundingClientRect gives it. */
export interface Anchor {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  readonly width: number;
}

export interface Screen {
  readonly width: number;
  readonly height: number;
}

/** Where the list goes in the window. One of top and bottom, and one of left and right, is set. */
export interface Placement {
  readonly top: number | null;
  readonly bottom: number | null;
  readonly left: number | null;
  readonly right: number | null;
  readonly minWidth: number;
  readonly maxWidth: number;
  readonly maxHeight: number;
}

/** One option's height, the list's own padding and border, and the space it keeps. */
export const ROW = 44;
const FRAME = 14;
const GAP = 6;
const EDGE = 12;
const TALLEST = 8 * ROW + FRAME;
const SHORTEST = 3 * ROW + FRAME;

/**
 * Puts the list under its button, or above it when there is more room
 * there and too little below. It never leaves the window: it grows no
 * taller than the room it has and scrolls inside instead.
 */
export function placeList(
  anchor: Anchor,
  screen: Screen,
  rows: number,
  align: 'start' | 'end',
): Placement {
  const wanted = Math.min(rows * ROW + FRAME, TALLEST);
  const below = screen.height - anchor.bottom - GAP - EDGE;
  const above = anchor.top - GAP - EDGE;
  const up = below < wanted && above > below;
  const maxHeight = Math.max(SHORTEST, Math.min(wanted, up ? above : below));
  const fromStart = align === 'start';
  const edge = fromStart ? anchor.left : screen.width - anchor.right;
  const side = Math.max(edge, EDGE);
  return {
    top: up ? null : anchor.bottom + GAP,
    bottom: up ? screen.height - anchor.top + GAP : null,
    left: fromStart ? side : null,
    right: fromStart ? null : side,
    minWidth: Math.min(anchor.width, screen.width - 2 * EDGE),
    maxWidth: screen.width - side - EDGE,
    maxHeight,
  };
}
