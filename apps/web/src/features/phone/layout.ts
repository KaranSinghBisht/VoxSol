import { isPoseName, type PoseName } from './pose';
import type { Place } from './track';

/** One rest of the phone: the part of the page it goes with, how it is held, and where it stands. */
export interface Cue {
  readonly pose: PoseName;
  /** The box it stands in, as it is in the window now. */
  readonly place: () => Place;
  /** The labels that point at it while it rests here. */
  readonly notes: readonly HTMLElement[];
}

export interface Layout {
  readonly cues: readonly Cue[];
  /** How far the page is scrolled when the phone rests at each cue. */
  readonly rests: readonly number[];
  /** How far it is scrolled now. */
  readonly scroll: () => number;
  /** Whether the page has scrolled since this was last asked. */
  readonly moved: () => boolean;
}

interface Found {
  readonly cue: Cue;
  readonly rest: number;
  /** Whether it is a heading's, marked `data-phone-top`. */
  readonly heading: boolean;
}

function boxOf(element: HTMLElement): Place {
  const box = element.getBoundingClientRect();
  return {
    x: box.left + box.width / 2,
    y: box.top + box.height / 2,
    width: box.width,
    height: box.height,
  };
}

/**
 * How far the page is scrolled when the phone rests at `part`. A slot that
 * scrolls with the page rests in the middle of the window. A pinned slot
 * waits for its words, which are read in the middle of what it leaves free:
 * beside it that is the whole window, and under it the rest of the window.
 * A part marked `data-phone-top` rests where a link to it stops the page.
 */
function restOf(part: HTMLElement, slot: HTMLElement): number {
  if (part.dataset['phoneTop'] !== undefined) {
    const margin = parseFloat(getComputedStyle(part).scrollMarginTop) || 0;
    return window.scrollY + part.getBoundingClientRect().top - margin;
  }
  const tall = window.innerHeight;
  const pinned = slot.closest<HTMLElement>('[data-phone-pinned]');
  if (pinned === null) return window.scrollY + boxOf(slot).y - tall / 2;
  const foot = parseFloat(getComputedStyle(pinned).top) + pinned.offsetHeight;
  const line = foot > tall * 0.9 ? tall / 2 : (foot + tall) / 2;
  return window.scrollY + boxOf(part).y - line;
}

/**
 * Reads the page's own marks. `data-phone-cue` on a part names the pose;
 * `data-phone-slot` on an empty box is where the phone stands, and a cue
 * names its slot with `data-in`. A slot that is not shown, such as one only
 * a wide window has, takes its cue with it.
 */
export function layoutOf(root: HTMLElement): Layout {
  const slots = new Map(
    [...root.querySelectorAll<HTMLElement>('[data-phone-slot]')].map((slot) => [
      slot.dataset['phoneSlot'],
      slot,
    ]),
  );
  const found: Found[] = [];
  for (const part of root.querySelectorAll<HTMLElement>('[data-phone-cue]')) {
    const pose = part.dataset['phoneCue'];
    const slot = slots.get(part.dataset['in']);
    if (!isPoseName(pose) || slot === undefined || slot.offsetHeight === 0) continue;
    const heading = part.dataset['phoneTop'] !== undefined;
    // A heading's rest leaves the labels to the words under it.
    const labels = heading ? [] : root.querySelectorAll<HTMLElement>(`[data-phone-note="${pose}"]`);
    const cue = { pose, place: () => boxOf(slot), notes: [...labels] };
    found.push({ cue, heading, rest: restOf(part, slot) });
  }
  // In a tall window the words come to rest before a link to their heading would: one rest is enough.
  const kept = found.filter(
    ({ heading, rest }, index) => !heading || rest < (found[index + 1]?.rest ?? Infinity),
  );
  let scrolled = -1;
  return {
    cues: kept.map(({ cue }) => cue),
    rests: kept.map(({ rest }) => rest),
    scroll: () => window.scrollY,
    moved: () => {
      const moved = window.scrollY !== scrolled;
      scrolled = window.scrollY;
      return moved;
    },
  };
}
