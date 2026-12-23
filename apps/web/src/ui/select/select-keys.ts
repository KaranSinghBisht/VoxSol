/** What a key press does to the list. */
export type Step =
  | { readonly kind: 'open'; readonly index: number }
  | { readonly kind: 'move'; readonly index: number }
  | { readonly kind: 'choose'; readonly index: number }
  | { readonly kind: 'close' }
  | { readonly kind: 'none' };

export interface KeyPress {
  readonly key: string;
  /** Alt, Control or Command was held: a shortcut, not typing. */
  readonly modified: boolean;
  /** When it was pressed, in milliseconds. */
  readonly at: number;
}

export interface ListNow {
  /** The highlighted option, or null while the list is closed. */
  readonly active: number | null;
  /** The chosen option, or -1 when the value is none of them. */
  readonly selected: number;
  readonly labels: readonly string[];
}

/** The letters typed so far, and when the last one came. */
export interface Typing {
  readonly text: string;
  readonly at: number;
}

const NONE: Step = { kind: 'none' };
/** How far Page Up and Page Down go. */
const PAGE = 8;
/** How long typed letters are read as one word. */
const TYPING_PAUSE_MS = 700;
const OPENING_KEYS: readonly string[] = ['ArrowDown', 'ArrowUp', 'Enter', ' ', 'Home', 'End'];

function move(index: number, count: number): Step {
  return { kind: 'move', index: Math.min(Math.max(index, 0), count - 1) };
}

/**
 * What a key does while the list is open. Tab closes it and changes
 * nothing: only Enter, Space or a tap choose, so a token or a person is
 * never changed by moving on.
 */
function openStep(key: string, active: number, count: number): Step {
  switch (key) {
    case 'ArrowDown':
      return move(active + 1, count);
    case 'ArrowUp':
      return move(active - 1, count);
    case 'PageDown':
      return move(active + PAGE, count);
    case 'PageUp':
      return move(active - PAGE, count);
    case 'Home':
      return move(0, count);
    case 'End':
      return move(count - 1, count);
    case 'Enter':
    case ' ':
      return { kind: 'choose', index: active };
    case 'Escape':
    case 'Tab':
      return { kind: 'close' };
    default:
      return NONE;
  }
}

/** A closed list opens on the chosen option, or at an end for Home and End. */
function closedStep(key: string, selected: number, count: number): Step {
  if (!OPENING_KEYS.includes(key)) return NONE;
  if (key === 'Home') return { kind: 'open', index: 0 };
  if (key === 'End') return { kind: 'open', index: count - 1 };
  return { kind: 'open', index: Math.max(selected, 0) };
}

/** A letter or digit typed to jump to an option, not a key that does something. */
function isTypedCharacter(press: KeyPress): boolean {
  return !press.modified && press.key !== ' ' && Array.from(press.key).length === 1;
}

/**
 * The option that typing leads to, or -1. One letter, or the same letter
 * again, goes to the next option that starts with it after the highlight;
 * several letters go to the first option that starts with all of them.
 */
export function findTyped(labels: readonly string[], typed: string, from: number): number {
  const letters = Array.from(typed.toLocaleLowerCase());
  const first = letters[0];
  if (first === undefined || labels.length === 0) return -1;
  const oneLetter = letters.every((each) => each === first);
  const wanted = oneLetter ? first : letters.join('');
  const start = oneLetter ? from + 1 : Math.max(from, 0);
  for (let step = 0; step < labels.length; step += 1) {
    const index = (((start + step) % labels.length) + labels.length) % labels.length;
    if (labels[index]?.toLocaleLowerCase().startsWith(wanted) === true) return index;
  }
  return -1;
}

/**
 * What one key press does, and the typing to remember after it. Typing a
 * name never chooses by itself: it opens the list on the match, or moves
 * the highlight there.
 */
export function stepFor(
  press: KeyPress,
  now: ListNow,
  typing: Typing,
): { readonly step: Step; readonly typing: Typing } {
  const count = now.labels.length;
  if (count === 0) return { step: NONE, typing };
  if (isTypedCharacter(press)) {
    const text = (press.at - typing.at < TYPING_PAUSE_MS ? typing.text : '') + press.key;
    const index = findTyped(now.labels, text, now.active ?? now.selected);
    const kind = now.active === null ? 'open' : 'move';
    return { step: index < 0 ? NONE : { kind, index }, typing: { text, at: press.at } };
  }
  const step =
    now.active === null
      ? closedStep(press.key, now.selected, count)
      : openStep(press.key, now.active, count);
  return { step, typing };
}
