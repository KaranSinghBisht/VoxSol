import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageDocument, PageElement } from '@/testing/page-dom';
import { layoutOf } from '../layout';

/** Where a box is on the page, however far the page is scrolled. */
interface Spot {
  readonly top: number;
  readonly height: number;
  readonly left?: number;
  readonly width?: number;
}

const TALL = 800;
const screen = { innerHeight: TALL, scrollY: 0 };
let page = new PageDocument();

/** The page tool has no sizes and no marks to look for, so these boxes bring their own. */
class Box extends PageElement {
  constructor(
    marks: Readonly<Record<string, string>>,
    private readonly spot: Spot,
    inside: readonly Box[] = [],
  ) {
    super(page, 'div');
    Object.assign(this.dataset, marks);
    Object.defineProperty(this, 'offsetHeight', { value: spot.height });
    for (const box of inside) this.appendChild(box);
  }

  override getBoundingClientRect() {
    const { left = 0, width = 100, height } = this.spot;
    const top = this.spot.top - screen.scrollY;
    return { top, bottom: top + height, left, right: left + width, width, height };
  }

  querySelectorAll(selector: string): PageElement[] {
    return this.all((element) => marked(element, selector));
  }

  closest(selector: string): PageElement | null {
    return this.around((element) => marked(element, selector));
  }
}

/** Whether an element carries the one mark asked for, such as [data-phone-note="check"]. */
function marked(element: PageElement, selector: string): boolean {
  const [, name = '', value] = /^\[data-([a-z-]+)(?:="([^"]*)")?\]$/.exec(selector) ?? [];
  if (name === '') throw new Error(`This page cannot look for ${selector}.`);
  const held = element.dataset[name.replace(/-(.)/g, (_, letter: string) => letter.toUpperCase())];
  return held !== undefined && (value === undefined || held === value);
}

const cue = (pose: string, slot: string, spot: Spot) => new Box({ phoneCue: pose, in: slot }, spot);
const slot = (name: string, spot: Spot) => new Box({ phoneSlot: name }, spot);
const read = (...inside: readonly Box[]) =>
  layoutOf(new Box({}, { top: 0, height: 9000 }, inside) as unknown as HTMLElement);

beforeEach(() => {
  page = new PageDocument();
  screen.scrollY = 0;
  vi.stubGlobal('window', screen);
  vi.stubGlobal('getComputedStyle', () => ({ top: '60px', scrollMarginTop: '64px' }));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("reading the page's marks", () => {
  it('finds each rest in the order of the page, with the box it stands in', () => {
    const layout = read(
      slot('hero', { top: 100, height: 600, left: 700, width: 400 }),
      cue('hero', 'hero', { top: 0, height: 800 }),
      cue('speak', 'example', { top: 3000, height: 900 }),
      slot('example', { top: 3100, height: 700 }),
    );
    expect(layout.cues.map(({ pose }) => pose)).toEqual(['hero', 'speak']);
    expect(layout.cues[0]?.place()).toEqual({ x: 900, y: 400, width: 400, height: 600 });
    expect(layout.rests).toHaveLength(2);
  });

  it('leaves out a part whose slot is missing, or not shown, or whose pose nobody knows', () => {
    const layout = read(
      slot('hero', { top: 100, height: 600 }),
      slot('hidden', { top: 900, height: 0 }),
      cue('hero', 'hero', { top: 0, height: 800 }),
      cue('say', 'nowhere', { top: 900, height: 500 }),
      cue('check', 'hidden', { top: 1400, height: 500 }),
      cue('dancing', 'hero', { top: 1900, height: 500 }),
    );
    expect(layout.cues.map(({ pose }) => pose)).toEqual(['hero']);
    expect(layout.rests).toHaveLength(1);
  });

  it('gives each rest its own labels, and no other', () => {
    const labels = ['check', 'board', 'check'].map(
      (pose) => new Box({ phoneNote: pose }, { top: 0, height: 10 }),
    );
    const { cues } = read(
      slot('how', { top: 100, height: 600 }),
      cue('say', 'how', { top: 0, height: 500 }),
      cue('check', 'how', { top: 500, height: 500 }),
      ...labels,
    );
    expect(cues.map(({ notes }) => notes)).toEqual([[], [labels[0], labels[2]]]);
  });

  it('finds nothing on a page with no marks', () => {
    expect(read()).toMatchObject({ cues: [], rests: [] });
  });
});

describe('where the page is scrolled when the phone rests', () => {
  /** A slot held under the top of the window, and the words that scroll past it. */
  const pinned = (height: number) =>
    read(
      new Box({ phonePinned: '' }, { top: 900, height }, [slot('how', { top: 900, height })]),
      cue('say', 'how', { top: 2000, height: 400 }),
      cue('check', 'how', { top: 2600, height: 400 }),
    );

  it('has a slot that scrolls with the page in the middle of the window', () => {
    const { rests } = read(
      slot('hero', { top: 1000, height: 600 }),
      cue('hero', 'hero', { top: 700, height: 2000 }),
    );
    expect(rests).toEqual([1300 - TALL / 2]);
  });

  it('has the words beside a pinned slot in the middle of the window', () => {
    expect(pinned(TALL - 60).rests).toEqual([2200 - TALL / 2, 2800 - TALL / 2]);
  });

  it('has the words under a pinned slot in the middle of what it leaves free', () => {
    const line = (60 + 400 + TALL) / 2;
    expect(pinned(400).rests).toEqual([2200 - line, 2800 - line]);
  });

  it('has a heading marked for it where a link to it stops the page, and gives it no labels', () => {
    const label = new Box({ phoneNote: 'say' }, { top: 0, height: 10 });
    const heading = new Box(
      { phoneCue: 'say', in: 'how', phoneTop: '' },
      { top: 1500, height: 4000 },
    );
    screen.scrollY = 300;
    const { rests, cues } = read(
      new Box({ phonePinned: '' }, { top: 1500, height: 740 }, [
        slot('how', { top: 1500, height: 740 }),
      ]),
      heading,
      cue('say', 'how', { top: 2000, height: 400 }),
      label,
    );
    expect(rests[0]).toBe(1500 - 64);
    expect(cues.map(({ notes }) => notes)).toEqual([[], [label]]);
  });

  it('leaves out a heading whose words have come to rest before it, as in a tall window', () => {
    const { rests, cues } = read(
      slot('how', { top: 1500, height: 600 }),
      new Box({ phoneCue: 'open', in: 'how', phoneTop: '' }, { top: 1500, height: 4000 }),
      cue('open', 'how', { top: 1550, height: 100 }),
    );
    expect(cues).toHaveLength(1);
    expect(rests).toEqual([1800 - TALL / 2]);
  });

  it('is the same wherever the page is scrolled when it is read', () => {
    const before = pinned(400).rests;
    screen.scrollY = 1700;
    expect(pinned(400).rests).toEqual(before);
  });
});

describe('whether the page has scrolled', () => {
  it('is said once for each scroll', () => {
    const layout = read();
    expect(layout.moved()).toBe(true);
    expect(layout.moved()).toBe(false);
    screen.scrollY = 40;
    expect(layout.scroll()).toBe(40);
    expect(layout.moved()).toBe(true);
    expect(layout.moved()).toBe(false);
  });
});
