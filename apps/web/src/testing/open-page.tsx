import type { ReactNode } from 'react';
import { onTestFinished, vi } from 'vitest';
import { dispatch, PageDocument, PageElement, PageNode } from './page-dom';
import { createRoot } from './react-client';
import { inLanguage, type TestLocale } from './render-screen';
import { allowAct, settle, settledUntil } from './settle';

export interface PageOptions {
  readonly locale?: TestLocale;
  /** The app's own providers, around the screen. */
  readonly around?: (screen: ReactNode) => ReactNode;
  /** The whole page is in the window, for what waits until it is seen. */
  readonly inView?: boolean;
}

/** A button or link, as a person or a screen reader finds it. */
export interface Pressable {
  /** Whether it says it does nothing now, natively or with aria-disabled. */
  readonly off: boolean;
  /** Whether it is the chosen one of a set. */
  readonly chosen: boolean;
  /** Where a link leads. Null for a button. */
  readonly leads: string | null;
}

/** A screen a person can use: read it, press what is on it, type into it. */
export interface Page {
  /** Everything written on the screen, one space between pieces. */
  readonly words: () => string;
  /** The names of its buttons and links, in order, and of the lines that open a fold. */
  readonly buttons: () => string[];
  readonly button: (name: string) => Pressable;
  /** Where its links lead, in order. */
  readonly links: () => string[];
  /** Whether a link to a part of this page, such as "#how", finds that part. */
  readonly holdsPart: (link: string) => boolean;
  /** Presses the one button or link of that name, as a tap does. It may do nothing, if it says so. */
  readonly press: (name: string) => Promise<void>;
  /** Opens a section from the page's bar, whatever else on the screen has the same name. */
  readonly go: (section: string) => Promise<void>;
  /** Moves the keyboard to a button by its name, or to the field labelled so, as tabbing to it does. */
  readonly focus: (name: string) => Promise<void>;
  /** Presses a key on whatever has the keyboard, and lets it go. */
  readonly key: (key: string) => Promise<void>;
  /** Types into the field labelled so (or whose label holds the words), in place of what was there. */
  readonly type: (label: string, text: string) => Promise<void>;
  /** Picks an option by its words from the list whose label holds these words. */
  readonly choose: (label: string, option: string) => Promise<void>;
  /** Presses the tick box or switch whose label holds these words. */
  readonly tick: (label: string) => Promise<void>;
  /** Whether that tick box or switch is on. */
  readonly ticked: (label: string) => boolean;
  /** What a field holds: the text typed, or the words of the option picked. */
  readonly holds: (label: string) => string;
  /** Waits until these words are on the screen. */
  readonly reads: (words: string | RegExp) => Promise<void>;
  /** Waits until `ready` says so. */
  readonly until: (ready: () => boolean) => Promise<void>;
  /** Runs something outside the screen that changes it, such as a late answer. */
  readonly act: (work: () => unknown) => Promise<void>;
  /** What the keyboard would act on, by name. */
  readonly focused: () => string;
  /** Turns to another tab or app: the page is still open, but hidden. */
  readonly hide: () => Promise<void>;
  /** Shows it with other props, or another screen in its place. */
  readonly show: (screen: ReactNode) => Promise<void>;
  /** Takes the screen away: its cleanups run. */
  readonly leave: () => Promise<void>;
}

/** VoxSol's own drop-down list, which is a button that opens one (ui/select). It is a field here. */
const isList = (element: PageElement) => element.getAttribute('role') === 'combobox';

const isFold = (node: PageNode | null): node is PageElement =>
  node instanceof PageElement && node.tagName === 'DETAILS';

/** What is in a fold (`details`) that is closed: all but the line that opens it. */
const folded = ({ parentNode, tagName }: PageElement) =>
  isFold(parentNode) && !parentNode.hasAttribute('open') && tagName !== 'SUMMARY';

const unread = (element: PageElement) =>
  element.getAttribute('aria-hidden') === 'true' ||
  element.hasAttribute('hidden') ||
  folded(element);

/** As a screen reader names it: by the pieces it points at, else its own label, else its words. */
function nameOf(element: PageElement): string {
  const pieces = element.getAttribute('aria-labelledby')?.split(' ') ?? [];
  const body = element.ownerDocument?.body;
  const named = pieces.flatMap((id) => body?.all((at) => at.getAttribute('id') === id) ?? []);
  if (named.length > 0) return named.map((at) => at.words(unread)).join(' ');
  return element.getAttribute('aria-label') ?? element.words(unread);
}

function pressables(body: PageElement): PageElement[] {
  return body.all(
    (at) =>
      ['BUTTON', 'A', 'SUMMARY'].includes(at.tagName) && !isList(at) && at.around(unread) === null,
  );
}

function found(body: PageElement, name: string): PageElement {
  const named = pressables(body).filter((element) => nameOf(element) === name);
  const [only] = named;
  if (only !== undefined && named.length === 1) return only;
  const there = pressables(body).map(nameOf).join(' | ');
  throw new Error(`${String(named.length)} buttons are named "${name}". There are: ${there}`);
}

/** The bar of sections, or whatever the page marks as its way around. */
function bar(body: PageElement): PageElement {
  const [only] = body.all((at) => at.tagName === 'NAV');
  if (only === undefined) throw new Error('There is no bar of sections on this screen.');
  return only;
}

const isField = (element: PageElement) =>
  ['INPUT', 'SELECT', 'TEXTAREA'].includes(element.tagName) || isList(element);

/** The labels that say exactly these words, or else those that hold them. */
function labelled(body: PageElement, words: string): PageElement[] {
  const labels = body.all((at) => at.tagName === 'LABEL' && at.around(unread) === null);
  const exact = labels.filter((at) => at.words(unread) === words);
  return exact.length > 0 ? exact : labels.filter((at) => at.words(unread).includes(words));
}

/** The field a label belongs to: the one it names, or the one inside it. */
function fieldOf(body: PageElement, label: string): PageElement {
  const fields = labelled(body, label).flatMap((at) => {
    const id = at.getAttribute('for');
    if (id === null) return at.all(isField);
    return body.all((element) => element.getAttribute('id') === id);
  });
  const [only] = fields;
  if (only !== undefined && fields.length === 1) return only;
  throw new Error(`${String(fields.length)} fields are labelled "${label}" on: ${body.words()}`);
}

/** Opens a fold, or closes it. */
function turn(fold: PageNode | null): void {
  if (!isFold(fold)) return;
  if (fold.hasAttribute('open')) fold.removeAttribute('open');
  else fold.setAttribute('open', '');
}

/**
 * What a browser does when a control is tapped: the finger down and up, the
 * click, then a form's submit if it asks for one.
 */
function tap(element: PageElement): void {
  if (element.hasAttribute('disabled')) return;
  dispatch(element, 'pointerdown');
  dispatch(element, 'pointerup');
  element.focus();
  if (!dispatch(element, 'click')) return;
  if (element.tagName === 'SUMMARY') turn(element.parentNode);
  if (element.tagName !== 'BUTTON') return;
  if ((element.getAttribute('type') ?? 'submit') !== 'submit') return;
  const form = element.around((at) => at.tagName === 'FORM');
  if (form !== null) dispatch(form, 'submit');
}

/** The keyboard moves to a field. */
function enter(field: PageElement): void {
  field.focus();
  dispatch(field, 'focusin');
}

/** A key pressed and let go, and what Enter and Space do to a button that does not take them for itself. */
function strike(held: PageElement, key: string): void {
  const taken = !dispatch(held, 'keydown', key);
  if (!taken && held.tagName === 'BUTTON' && (key === 'Enter' || key === ' ')) {
    dispatch(held, 'click');
  }
  dispatch(held, 'keyup', key);
}

/** Where the keyboard can go: a button by its name, or else a field by its label. */
function reachable(body: PageElement, name: string): PageElement {
  return pressables(body).find((element) => nameOf(element) === name) ?? fieldOf(body, name);
}

function fill(field: PageElement, text: string): void {
  enter(field);
  field.write(text);
  dispatch(field, 'input');
}

/** The choices of VoxSol's own list while it is open. It is drawn over the page, not beside its button. */
function choices(body: PageElement, field: PageElement): PageElement[] {
  const id = field.getAttribute('aria-controls');
  const lists = body.all((at) => id !== null && at.getAttribute('id') === id);
  return lists.flatMap((list) => list.all((at) => at.getAttribute('role') === 'option'));
}

/** Opens VoxSol's own list with a tap, and taps a choice. */
async function pickFrom(body: PageElement, field: PageElement, words: string): Promise<void> {
  await settle(() => {
    tap(field);
  });
  const open = choices(body, field);
  const option = open.find((at) => at.words(unread) === words);
  if (option === undefined) {
    const there = open.map((at) => at.words(unread)).join(' | ');
    await settle(() => {
      tap(field);
    });
    throw new Error(`There is no "${words}" in: ${there}`);
  }
  await settle(() => {
    tap(option);
  });
}

function pick(field: PageElement, words: string): void {
  const option = field.options.find((at) => at.words() === words);
  if (option === undefined) throw new Error(`There is no "${words}" in: ${field.words()}`);
  enter(field);
  for (const other of field.options) other.selected = other === option;
  dispatch(field, 'change');
}

/** A tick box flips before anything hears of the click, as in a browser. */
function flip(field: PageElement): void {
  if (field.hasAttribute('disabled')) return;
  field.focus();
  field.checked = !field.checked;
  dispatch(field, 'click');
}

type Reading = Pick<
  Page,
  'words' | 'buttons' | 'button' | 'links' | 'holdsPart' | 'ticked' | 'holds' | 'focused'
>;

function heldIn(field: PageElement): string {
  if (isList(field)) return field.words(unread);
  if (field.tagName !== 'SELECT') return field.value;
  return field.options.find((at) => at.selected)?.words() ?? '';
}

function readerOf(body: PageElement): Reading {
  return {
    ticked: (label) => fieldOf(body, label).checked,
    holds: (label) => heldIn(fieldOf(body, label)),
    words: () => body.words(unread),
    buttons: () => pressables(body).map(nameOf),
    links: () => pressables(body).flatMap((at) => at.getAttribute('href') ?? []),
    holdsPart: (link) => body.all((at) => `#${at.getAttribute('id') ?? ''}` === link).length === 1,
    button: (name) => {
      const it = found(body, name);
      const off = it.hasAttribute('disabled') || it.getAttribute('aria-disabled') === 'true';
      const chosen = it.getAttribute('aria-pressed') === 'true';
      return { off, chosen, leads: it.getAttribute('href') };
    },
    focused: () => {
      const at = body.ownerDocument?.activeElement ?? body;
      return at === body ? '' : nameOf(at);
    },
  };
}

type Using = Pick<Page, 'press' | 'go' | 'focus' | 'key' | 'type' | 'choose' | 'tick'>;

/** What a person does to a screen. What they reach for is found before anything happens. */
function handsOn(body: PageElement): Using {
  const doing = (element: PageElement, work: (element: PageElement) => void) =>
    settle(() => {
      work(element);
    });
  return {
    press: (name) => doing(found(body, name), tap),
    go: (section) => doing(found(bar(body), section), tap),
    focus: (name) => doing(reachable(body, name), enter),
    key: (key) =>
      doing(body.ownerDocument?.activeElement ?? body, (held) => {
        strike(held, key);
      }),
    type: (label, text) =>
      doing(fieldOf(body, label), (field) => {
        fill(field, text);
      }),
    choose: (label, option) => {
      const field = fieldOf(body, label);
      if (isList(field)) return pickFrom(body, field, option);
      return doing(field, () => {
        pick(field, option);
      });
    },
    tick: (label) => doing(fieldOf(body, label), flip),
  };
}

/** Nothing on this page changes size or scrolls out of view. */
class NothingMoves {
  observe(): void {}
  disconnect(): void {}
}

/** The whole page fits the window, so a browser says of each part that it is in view. */
class AllInView extends NothingMoves {
  constructor(private readonly tell: (entries: readonly object[]) => void) {
    super();
  }

  override observe(target?: object): void {
    this.tell([{ target, isIntersecting: true }]);
  }
}

/** Next's links fetch the page they lead to when the browser has nothing to do. Here it never has. */
const NEVER_IDLE = { setTimeout: () => 0 };

/**
 * For tests: opens a screen as a person has it, drawn by React's own client
 * with its effects, and lets the test press and type. A tap goes the way a
 * browser sends it, so a button that is off, or covered by `stopPropagation`,
 * does what it would there. The page closes itself when the test ends.
 */
export async function openPage(first: ReactNode, options: PageOptions = {}): Promise<Page> {
  allowAct();
  const { locale = 'en', around = (screen: ReactNode) => screen, inView = false } = options;
  const document = new PageDocument();
  vi.stubGlobal('document', document);
  vi.stubGlobal('Node', PageNode);
  vi.stubGlobal('ResizeObserver', NothingMoves);
  vi.stubGlobal('IntersectionObserver', inView ? AllInView : NothingMoves);
  vi.stubGlobal('HTMLElement', PageElement);
  vi.stubGlobal('self', NEVER_IDLE);
  const { body } = document;
  const root = createRoot(body as unknown as Element);
  const show = (screen: ReactNode) =>
    settle(() => {
      root.render(inLanguage(around(screen), locale));
    });
  const leave = () =>
    settle(() => {
      root.unmount();
    });
  onTestFinished(leave);
  await show(first);
  const reader = readerOf(body);
  const says = (words: string | RegExp) =>
    typeof words === 'string' ? reader.words().includes(words) : words.test(reader.words());
  return {
    ...reader,
    ...handsOn(body),
    show,
    leave,
    act: settle,
    hide: () =>
      settle(() => {
        Object.assign(document, { hidden: true, visibilityState: 'hidden' });
        dispatch(document, 'visibilitychange');
      }),
    reads: (words) =>
      settledUntil(
        () => says(words),
        () => `The screen never said ${String(words)}. It says: ${reader.words()}`,
      ),
    until: (ready) =>
      settledUntil(ready, () => `It never came. The screen says: ${reader.words()}`),
  };
}
