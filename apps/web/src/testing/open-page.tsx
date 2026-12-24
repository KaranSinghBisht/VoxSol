import type { ReactNode } from 'react';
import { onTestFinished, vi } from 'vitest';
import { dispatch, PageDocument, PageElement } from './page-dom';
import { createRoot } from './react-client';
import { inLanguage, type TestLocale } from './render-screen';
import { allowAct, settle, settledUntil } from './settle';

export interface PageOptions {
  readonly locale?: TestLocale;
  /** The app's own providers, around the screen. */
  readonly around?: (screen: ReactNode) => ReactNode;
}

/** A button or link, as a person or a screen reader finds it. */
export interface Pressable {
  /** Whether it says it does nothing now, natively or with aria-disabled. */
  readonly off: boolean;
  /** Whether it is the chosen one of a set. */
  readonly chosen: boolean;
}

/** A screen a person can use: read it, press what is on it, type into it. */
export interface Page {
  /** Everything written on the screen, one space between pieces. */
  readonly words: () => string;
  /** The names of its buttons and links, in order. */
  readonly buttons: () => string[];
  readonly button: (name: string) => Pressable;
  /** Presses the one button or link of that name, as a tap does. It may do nothing, if it says so. */
  readonly press: (name: string) => Promise<void>;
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
  /** Shows it with other props, or another screen in its place. */
  readonly show: (screen: ReactNode) => Promise<void>;
  /** Takes the screen away: its cleanups run. */
  readonly leave: () => Promise<void>;
}

const unread = (element: PageElement) =>
  element.getAttribute('aria-hidden') === 'true' || element.hasAttribute('hidden');

function nameOf(element: PageElement): string {
  return element.getAttribute('aria-label') ?? element.words(unread);
}

function pressables(body: PageElement): PageElement[] {
  return body.all(
    (at) => (at.tagName === 'BUTTON' || at.tagName === 'A') && at.around(unread) === null,
  );
}

function found(body: PageElement, name: string): PageElement {
  const named = pressables(body).filter((element) => nameOf(element) === name);
  const [only] = named;
  if (only !== undefined && named.length === 1) return only;
  const there = pressables(body).map(nameOf).join(' | ');
  throw new Error(`${String(named.length)} buttons are named "${name}". There are: ${there}`);
}

const isField = (element: PageElement) => ['INPUT', 'SELECT', 'TEXTAREA'].includes(element.tagName);

/** The labels that say exactly these words, or else those that hold them. */
function labelled(body: PageElement, words: string): PageElement[] {
  const labels = body.all((at) => at.tagName === 'LABEL');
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

/**
 * What a browser does when a control is tapped: the finger down and up, the
 * click, then a form's submit if it asks for one.
 */
function tap(element: PageElement): void {
  if (element.hasAttribute('disabled')) return;
  dispatch(element, 'pointerdown');
  dispatch(element, 'pointerup');
  element.focus();
  if (!dispatch(element, 'click') || element.tagName !== 'BUTTON') return;
  if ((element.getAttribute('type') ?? 'submit') !== 'submit') return;
  const form = element.around((at) => at.tagName === 'FORM');
  if (form !== null) dispatch(form, 'submit');
}

function fill(field: PageElement, text: string): void {
  field.focus();
  dispatch(field, 'focusin');
  field.write(text);
  dispatch(field, 'input');
}

function pick(field: PageElement, words: string): void {
  const option = field.options.find((at) => at.words() === words);
  if (option === undefined) throw new Error(`There is no "${words}" in: ${field.words()}`);
  field.focus();
  dispatch(field, 'focusin');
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

type Reading = Pick<Page, 'words' | 'buttons' | 'button' | 'ticked' | 'holds' | 'focused'>;

function heldIn(field: PageElement): string {
  if (field.tagName !== 'SELECT') return field.value;
  return field.options.find((at) => at.selected)?.words() ?? '';
}

function readerOf(body: PageElement): Reading {
  return {
    ticked: (label) => fieldOf(body, label).checked,
    holds: (label) => heldIn(fieldOf(body, label)),
    words: () => body.words(unread),
    buttons: () => pressables(body).map(nameOf),
    button: (name) => {
      const it = found(body, name);
      const off = it.hasAttribute('disabled') || it.getAttribute('aria-disabled') === 'true';
      return { off, chosen: it.getAttribute('aria-pressed') === 'true' };
    },
    focused: () => {
      const at = body.ownerDocument?.activeElement ?? body;
      return at === body ? '' : nameOf(at);
    },
  };
}

type Using = Pick<Page, 'press' | 'type' | 'choose' | 'tick'>;

/** What a person does to a screen. What they reach for is found before anything happens. */
function handsOn(body: PageElement): Using {
  const doing = (element: PageElement, work: (element: PageElement) => void) =>
    settle(() => {
      work(element);
    });
  return {
    press: (name) => doing(found(body, name), tap),
    type: (label, text) =>
      doing(fieldOf(body, label), (field) => {
        fill(field, text);
      }),
    choose: (label, option) =>
      doing(fieldOf(body, label), (field) => {
        pick(field, option);
      }),
    tick: (label) => doing(fieldOf(body, label), flip),
  };
}

/**
 * For tests: opens a screen as a person has it, drawn by React's own client
 * with its effects, and lets the test press and type. A tap goes the way a
 * browser sends it, so a button that is off, or covered by `stopPropagation`,
 * does what it would there. The page closes itself when the test ends.
 */
export async function openPage(first: ReactNode, options: PageOptions = {}): Promise<Page> {
  allowAct();
  const { locale = 'en', around = (screen: ReactNode) => screen } = options;
  const document = new PageDocument();
  vi.stubGlobal('document', document);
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
    reads: (words) =>
      settledUntil(
        () => says(words),
        () => `The screen never said ${String(words)}. It says: ${reader.words()}`,
      ),
    until: (ready) =>
      settledUntil(ready, () => `It never came. The screen says: ${reader.words()}`),
  };
}
